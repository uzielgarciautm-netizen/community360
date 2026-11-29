#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
COMMUNITY 360 · Pipeline ETL en 9 etapas (TiDB Cloud Starter + Upstash Redis)
Autor: Uziel Alfonso García Ríos · Universidad Tecnológica Metropolitana (UTM)

Uso:
  python etl_community360.py --sin-nube      # Ejecuta etapas 1 a 7 (solo local -> depurados/)
  python etl_community360.py                 # Ejecuta etapas 1 a 9 (limpieza + TiDB + Redis)
  python etl_community360.py --aplicar-sql   # Ejecuta además sql/schema_tidb.sql antes de cargar
"""

import argparse
import json
import math
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

RAIZ = Path(__file__).resolve().parent
if load_dotenv:
    load_dotenv(RAIZ / ".env")

GEO_USUARIO = ["pais", "estado", "ciudad", "latitud", "longitud", "zona_horaria"]
GEO_INTERACCION = ["pais", "estado", "ciudad"]
TOKENS_VACIOS = {"", "na", "n/a", "null", "none", "nan", "nil", "-"}

RANGOS_EDAD_VALIDOS = {"18-24", "25-31", "32-38", "39+"}
ESTATUS_VALIDOS = {"activo", "en_riesgo", "inactivo"}
TIPOS_VALIDOS = {"mensaje", "comentario", "reaccion", "respuesta_encuesta", "rsvp_evento"}
CANALES_BASE = ["discord", "facebook", "instagram", "reddit", "telegram", "tiktok", "twitter/x", "whatsapp", "youtube"]
TEMAS_BASE = [
    "arte_comisiones",
    "bienvenida",
    "cosplay_fursuit",
    "eventos_convenciones",
    "memes_humor",
    "musica",
    "reglas_moderacion",
    "videojuegos",
]
ETIQUETAS_BASE = ["arte", "aviso", "comision", "evento", "humor", "juegos", "musica", "reglas"]

RE_ID_USUARIO = re.compile(r"^U\d{6}$")
RE_ID_INTERACCION = re.compile(r"^I\d{7}$")


def localizar_csv(nombre_archivo: str) -> Path:
    candidatos = [RAIZ / nombre_archivo, RAIZ / "etl" / nombre_archivo]
    for ruta in candidatos:
        if ruta.exists():
            return ruta
    raise FileNotFoundError(f"No se encontró {nombre_archivo} en {RAIZ} ni en {RAIZ / 'etl'}")


# ============================================================================
# ETAPA 1 · Duplicados
# ============================================================================
def quitar_duplicados(us: pd.DataFrame, it: pd.DataFrame, reporte: dict):
    reporte["usuarios_recibidos"] = int(len(us))
    reporte["interacciones_recibidas"] = int(len(it))

    n_us = len(us)
    us = us.drop_duplicates()
    us = us.drop_duplicates("id_usuario")
    alias_norm = us["alias"].astype(str).str.strip().str.casefold()
    us = us[~alias_norm.duplicated()]
    reporte["usuarios_duplicados"] = int(n_us - len(us))

    n_it = len(it)
    it = it.drop_duplicates()
    it = it.drop_duplicates("id_interaccion")
    reporte["interacciones_duplicadas"] = int(n_it - len(it))

    return us.copy(), it.copy()


# ============================================================================
# ETAPA 2 · Vacíos y nulos
# ============================================================================
def normalizar_nulos(us: pd.DataFrame, it: pd.DataFrame, reporte: dict):
    def limpiar_df(df: pd.DataFrame) -> pd.DataFrame:
        out = df.copy()
        for col in out.columns:
            serie = out[col].astype(str).str.strip()
            es_nulo = serie.str.casefold().isin(TOKENS_VACIOS)
            out[col] = serie.where(~es_nulo, np.nan)
        return out

    us = limpiar_df(us)
    it = limpiar_df(it)

    # Auditoría previa de ubicación en interacciones antes de normalizar 3FN
    sin_ubic_it = it[GEO_INTERACCION].isna().all(axis=1)
    reporte["interacciones_sin_ubicacion_origen"] = int(sin_ubic_it.sum())
    reporte["interacciones_con_ubicacion_repetida"] = int((~sin_ubic_it).sum())
    reporte["usuarios_sin_coordenadas"] = int(us[["latitud", "longitud"]].isna().any(axis=1).sum())
    reporte["interacciones_sin_texto"] = int(it["texto"].isna().sum())
    reporte["interacciones_sin_etiquetas"] = int(it["etiquetas"].isna().sum())

    reporte["nulos_usuarios"] = {c: int(us[c].isna().sum()) for c in us.columns}
    reporte["nulos_interacciones"] = {c: int(it[c].isna().sum()) for c in it.columns}
    return us, it


# ============================================================================
# ETAPA 3 · Estandarización de fechas, categorías y etiquetas
# ============================================================================
def estandarizar(us: pd.DataFrame, it: pd.DataFrame, reporte: dict):
    us = us.copy()
    it = it.copy()

    # Fechas DD/MM/AAAA -> YYYY-MM-DD
    for col_f in ["fecha_ingreso", "ultima_actividad"]:
        fechas = pd.to_datetime(us[col_f], format="%d/%m/%Y", errors="coerce")
        us[col_f] = fechas.dt.strftime("%Y-%m-%d")

    # Timestamp ISO -> DATETIME UTC sin zona
    ts = pd.to_datetime(it["timestamp"], utc=True, errors="coerce")
    it["fecha_hora"] = ts.dt.strftime("%Y-%m-%d %H:%M:%S")

    # Categorías en minúsculas y homologación "sí" -> "si"
    us["plataforma_principal"] = us["plataforma_principal"].astype(str).str.strip().str.lower()
    us["estatus"] = us["estatus"].astype(str).str.strip().str.lower()
    us["consentimiento_datos"] = (
        us["consentimiento_datos"]
        .astype(str)
        .str.strip()
        .str.lower()
        .replace({"sí": "si", "1": "si", "true": "si", "0": "no", "false": "no"})
    )
    us["rango_edad"] = us["rango_edad"].astype(str).str.strip()
    us["especie_fursona"] = us["especie_fursona"].astype(str).str.strip()
    us["interes_principal"] = us["interes_principal"].astype(str).str.strip()

    for col_cat in ["canal", "tipo", "tema", "dispositivo", "idioma"]:
        it[col_cat] = it[col_cat].where(it[col_cat].isna(), it[col_cat].astype(str).str.strip().str.lower())
    it["idioma"] = it["idioma"].fillna("es")

    # Separar etiquetas multivaluadas ("|") eliminando duplicadas en orden
    listas_etiquetas = []
    etiquetas_norm_str = []
    for valor in it["etiquetas"]:
        if pd.isna(valor):
            listas_etiquetas.append([])
            etiquetas_norm_str.append(np.nan)
        else:
            vistas = []
            for parte in str(valor).split("|"):
                limpia = parte.strip().lower()
                if limpia and limpia not in vistas:
                    vistas.append(limpia)
            listas_etiquetas.append(vistas)
            etiquetas_norm_str.append("|".join(vistas) if vistas else np.nan)

    it["_lista_etiquetas"] = listas_etiquetas
    it["etiquetas"] = etiquetas_norm_str

    # Detectar incoherencias entre longitud_texto del CSV y CHAR_LENGTH(texto) real
    long_real = it["texto"].fillna("").astype(str).str.len()
    long_csv = pd.to_numeric(it["longitud_texto"], errors="coerce")
    # En reacciones texto es NULL: si CSV trae longitud > 0 es incoherente
    es_reaccion_vacia = it["texto"].isna()
    incoh = (es_reaccion_vacia & long_csv.notna() & (long_csv > 0)) | (
        (~es_reaccion_vacia) & (long_csv != long_real)
    )
    it["_longitud_corregida"] = incoh
    it["longitud_texto_calculada"] = np.where(it["texto"].isna(), np.nan, long_real)
    reporte["longitud_texto_incoherente_total"] = int(incoh.sum())

    return us, it


# ============================================================================
# ETAPA 4 · Validación de tipos, rangos y marcado de valores atípicos
# ============================================================================
def validar_y_marcar_atipicos(us: pd.DataFrame, it: pd.DataFrame, reporte: dict):
    rechazos_us = []
    indices_us_ok = []

    cols_enteras_us = ["mensajes_30d", "reacciones_30d", "eventos_asistidos", "comisiones_compradas"]

    for idx, fila in us.iterrows():
        motivo = None
        id_u = str(fila.get("id_usuario") or "")
        if not RE_ID_USUARIO.match(id_u):
            motivo = "id_usuario con formato invalido"
        elif pd.isna(fila.get("alias")) or len(str(fila["alias"])) > 30:
            motivo = "alias vacio o excede 30 caracteres"
        elif pd.isna(fila.get("fecha_ingreso")) or pd.isna(fila.get("ultima_actividad")):
            motivo = "fecha_ingreso o ultima_actividad invalida"
        elif str(fila["ultima_actividad"]) < str(fila["fecha_ingreso"]):
            motivo = "ultima_actividad anterior a fecha_ingreso"
        elif fila.get("rango_edad") not in RANGOS_EDAD_VALIDOS:
            motivo = "rango_edad fuera de catalogo"
        elif fila.get("estatus") not in ESTATUS_VALIDOS:
            motivo = "estatus fuera de catalogo"
        elif fila.get("consentimiento_datos") not in {"si", "no"}:
            motivo = "consentimiento_datos invalido"
        elif str(fila.get("es_artista")) not in {"0", "1", "true", "false", "si", "no"}:
            motivo = "es_artista invalido"

        if not motivo:
            for c_int in cols_enteras_us:
                try:
                    v = float(fila[c_int])
                    if not v.is_integer() or v < 0:
                        motivo = f"{c_int} negativo o no entero"
                        break
                except Exception:
                    motivo = f"{c_int} no numerico"
                    break

        if not motivo:
            try:
                sp = float(fila["sentimiento_promedio"])
                if sp < -1.0 or sp > 1.0:
                    motivo = "sentimiento_promedio fuera de [-1, 1]"
            except Exception:
                motivo = "sentimiento_promedio no numerico"

        if not motivo and pd.notna(fila.get("latitud")):
            try:
                lat = float(fila["latitud"])
                if lat < -90.0 or lat > 90.0:
                    motivo = "latitud fuera de [-90, 90]"
            except Exception:
                motivo = "latitud no numerica"

        if not motivo and pd.notna(fila.get("longitud")):
            try:
                lon = float(fila["longitud"])
                if lon < -180.0 or lon > 180.0:
                    motivo = "longitud fuera de [-180, 180]"
            except Exception:
                motivo = "longitud no numerica"

        if motivo:
            copia = fila.to_dict()
            copia["motivo_rechazo"] = motivo
            rechazos_us.append(copia)
        else:
            indices_us_ok.append(idx)

    us_ok = us.loc[indices_us_ok].copy()
    for c_int in cols_enteras_us:
        us_ok[c_int] = us_ok[c_int].astype(float).astype(int)
    us_ok["es_artista"] = us_ok["es_artista"].isin(["1", "true", "si"]).astype(int)
    us_ok["sentimiento_promedio"] = us_ok["sentimiento_promedio"].astype(float).round(3)

    # Marcado de valores atípicos (> 3 * P99) sin borrar el registro
    atipicos = []
    for c_int in cols_enteras_us:
        p99 = float(us_ok[c_int].quantile(0.99))
        umbral = 3.0 * p99 if p99 > 0 else float("inf")
        fuera = us_ok[us_ok[c_int] > umbral]
        for _, f_at in fuera.iterrows():
            atipicos.append({
                "id_usuario": f_at["id_usuario"],
                "alias": f_at["alias"],
                "columna": c_int,
                "valor": int(f_at[c_int]),
                "percentil_99": round(p99, 2),
                "umbral_3x_p99": round(umbral, 2),
            })
    reporte["atipicos_detectados"] = atipicos

    # Validación de interacciones
    rechazos_it = []
    indices_it_ok = []
    for idx, fila in it.iterrows():
        motivo = None
        id_i = str(fila.get("id_interaccion") or "")
        id_u = str(fila.get("id_usuario") or "")
        tipo = fila.get("tipo")
        texto = fila.get("texto")

        if not RE_ID_INTERACCION.match(id_i):
            motivo = "id_interaccion con formato invalido"
        elif not RE_ID_USUARIO.match(id_u):
            motivo = "id_usuario con formato invalido en interaccion"
        elif pd.isna(fila.get("fecha_hora")):
            motivo = "timestamp invalido"
        elif tipo not in TIPOS_VALIDOS:
            motivo = "tipo de interaccion fuera de catalogo"
        elif pd.isna(texto) and tipo != "reaccion":
            motivo = "texto vacio en tipo distinto de reaccion"
        elif pd.notna(texto) and len(str(texto)) > 500:
            motivo = "texto excede 500 caracteres"
        elif pd.isna(fila.get("canal")) or pd.isna(fila.get("tema")) or pd.isna(fila.get("dispositivo")):
            motivo = "canal, tema o dispositivo vacio"

        if not motivo:
            try:
                sent = float(fila["sentimiento"])
                if sent < -1.0 or sent > 1.0:
                    motivo = "sentimiento fuera de [-1, 1]"
            except Exception:
                motivo = "sentimiento no numerico"

        if not motivo:
            try:
                rr = float(fila["reacciones_recibidas"])
                if not rr.is_integer() or rr < 0:
                    motivo = "reacciones_recibidas negativo o no entero"
            except Exception:
                motivo = "reacciones_recibidas no numerico"

        if motivo:
            rechazos_it.append((fila, motivo))
        else:
            indices_it_ok.append(idx)

    it_ok = it.loc[indices_it_ok].copy()
    it_ok["sentimiento"] = it_ok["sentimiento"].astype(float).round(2)
    it_ok["reacciones_recibidas"] = it_ok["reacciones_recibidas"].astype(float).astype(int)

    reporte["usuarios_rechazados_validacion"] = int(len(rechazos_us))
    reporte["interacciones_rechazadas_validacion"] = int(len(rechazos_it))

    return us_ok, it_ok, rechazos_us, rechazos_it


# ============================================================================
# ETAPA 5 · Verificación de integridad referencial (huérfanas -> cuarentena)
# ============================================================================
def verificar_referencias(us: pd.DataFrame, it: pd.DataFrame, rechazos_it: list, reporte: dict):
    registrados = set(us["id_usuario"])
    huerfana = ~it["id_usuario"].isin(registrados)
    reporte["interacciones_huerfanas"] = int(huerfana.sum())
    reporte["ids_huerfanos_distintos"] = int(it.loc[huerfana, "id_usuario"].nunique())

    for _, fila in it[huerfana].iterrows():
        rechazos_it.append((fila, "id_usuario no existe en el padron de usuarios"))

    it_validas = it[~huerfana].copy()
    reporte["usuarios_con_interacciones"] = int(it_validas["id_usuario"].nunique())
    return it_validas


# ============================================================================
# ETAPA 6 · Privacidad y tercera forma normal (3FN)
# ============================================================================
def aplicar_privacidad(us: pd.DataFrame, it: pd.DataFrame, rechazos_it: list, reporte: dict):
    us = us.copy()
    it = it.copy()

    sin_cons = us["consentimiento_datos"] == "no"
    con_geo = us.loc[sin_cons, GEO_USUARIO].notna().any(axis=1)
    us["_privacidad"] = False
    us.loc[con_geo[con_geo].index, "_privacidad"] = True
    us.loc[sin_cons, GEO_USUARIO] = np.nan

    reporte["usuarios_sin_consentimiento"] = int(sin_cons.sum())
    reporte["usuarios_ubicacion_anulada"] = int(us["_privacidad"].sum())

    ids_sin = set(us.loc[sin_cons, "id_usuario"])
    reporte["interacciones_de_usuarios_sin_consentimiento"] = int(
        it["id_usuario"].isin(ids_sin).sum()
    )

    # 3FN: eliminar columnas transitivas de ubicación de interaccion
    cols_quitar = [c for c in GEO_INTERACCION if c in it.columns]
    it = it.drop(columns=cols_quitar)

    # Privacidad sobre cuarentena: guardar JSON original SIN país, estado ni ciudad
    cuarentena_limpia = []
    cols_internas = {"_lista_etiquetas", "_longitud_corregida", "longitud_texto_calculada", "fecha_hora"}
    for fila, motivo in rechazos_it:
        reg = {}
        for k, v in fila.items():
            if k in GEO_INTERACCION or k in cols_internas:
                continue
            if isinstance(v, float) and math.isnan(v):
                reg[k] = None
            elif pd.isna(v):
                reg[k] = None
            else:
                reg[k] = v
        cuarentena_limpia.append({
            "id_interaccion": reg.get("id_interaccion"),
            "id_usuario": reg.get("id_usuario"),
            "motivo_rechazo": motivo,
            "registro_original": reg,
        })

    return us, it, cuarentena_limpia


# ============================================================================
# ETAPA 7 · Exportación de archivos depurados y reporte JSON
# ============================================================================
def exportar(us: pd.DataFrame, it: pd.DataFrame, rechazos_us: list, cuarentena: list, reporte: dict):
    dir_dep = RAIZ / "depurados"
    dir_dep.mkdir(parents=True, exist_ok=True)

    # Conteo de filas en interaccion_etiqueta
    total_etiquetas_rel = sum(len(lst) for lst in it["_lista_etiquetas"])
    reporte["usuarios_cargables"] = int(len(us))
    reporte["interacciones_cargables"] = int(len(it))
    reporte["filas_interaccion_etiqueta"] = int(total_etiquetas_rel)
    reporte["interacciones_longitud_corregida_aceptadas"] = int(it["_longitud_corregida"].sum())

    # Cifras de bitacora_etl
    recibidos = reporte["usuarios_recibidos"] + reporte["interacciones_recibidas"]
    aceptados = len(us) + len(it)
    transformados = int(us["_privacidad"].sum()) + int(it["_longitud_corregida"].sum())
    rechazados = len(rechazos_us) + len(cuarentena)

    reporte["bitacora"] = {
        "recibidos": int(recibidos),
        "aceptados": int(aceptados),
        "transformados": int(transformados),
        "rechazados": int(rechazados),
    }

    # 1. usuarios_depurados.csv
    cols_us_export = [
        "id_usuario", "alias", "fecha_ingreso", "ultima_actividad",
        "pais", "estado", "ciudad", "latitud", "longitud", "zona_horaria",
        "rango_edad", "especie_fursona", "interes_principal", "plataforma_principal",
        "es_artista", "mensajes_30d", "reacciones_30d", "eventos_asistidos",
        "comisiones_compradas", "sentimiento_promedio", "estatus", "consentimiento_datos",
    ]
    us_exp = us[cols_us_export].copy()
    us_exp["consentimiento_datos"] = (us_exp["consentimiento_datos"] == "si").astype(int)
    us_exp.to_csv(dir_dep / "usuarios_depurados.csv", index=False, encoding="utf-8-sig")

    # 2. interacciones_depuradas.csv
    cols_it_export = [
        "id_interaccion", "id_usuario", "fecha_hora", "canal", "tema", "tipo",
        "texto", "longitud_texto_calculada", "sentimiento", "idioma",
        "dispositivo", "reacciones_recibidas", "etiquetas",
    ]
    it_exp = it[cols_it_export].rename(columns={"longitud_texto_calculada": "longitud_texto"})
    it_exp.to_csv(dir_dep / "interacciones_depuradas.csv", index=False, encoding="utf-8-sig")

    # 3. interacciones_cuarentena.csv
    df_cuar = pd.DataFrame([
        {
            "id_interaccion": c["id_interaccion"],
            "id_usuario": c["id_usuario"],
            "motivo_rechazo": c["motivo_rechazo"],
            "registro_original": json.dumps(c["registro_original"], ensure_ascii=False),
        }
        for c in cuarentena
    ])
    df_cuar.to_csv(dir_dep / "interacciones_cuarentena.csv", index=False, encoding="utf-8-sig")

    # 4. usuarios_rechazados.csv (encabezado limpio si hubo 0)
    if rechazos_us:
        df_rej_us = pd.DataFrame(rechazos_us)
    else:
        df_rej_us = pd.DataFrame(columns=cols_us_export + ["motivo_rechazo"])
    df_rej_us.to_csv(dir_dep / "usuarios_rechazados.csv", index=False, encoding="utf-8-sig")

    # Respaldo analítico estructurado para el servidor Node (modo local sin credenciales aún)
    exportar_respaldo_servidor(us_exp, it, cuarentena, reporte)

    with open(dir_dep / "reporte_limpieza.json", "w", encoding="utf-8") as fh:
        json.dump(reporte, fh, ensure_ascii=False, indent=2)


def exportar_respaldo_servidor(us_exp: pd.DataFrame, it: pd.DataFrame, cuarentena: list, reporte: dict):
    dir_data = RAIZ / "server" / "data"
    dir_data.mkdir(parents=True, exist_ok=True)

    usuarios_json = json.loads(us_exp.to_json(orient="records"))
    it_limpia = it[[
        "id_interaccion", "id_usuario", "fecha_hora", "canal", "tema", "tipo",
        "texto", "sentimiento", "idioma", "dispositivo", "reacciones_recibidas", "_lista_etiquetas"
    ]].rename(columns={"_lista_etiquetas": "etiquetas"})
    interacciones_json = json.loads(it_limpia.to_json(orient="records"))

    respaldo = {
        "generado_en": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bitacora": reporte["bitacora"],
        "resumen_etl": {
            "usuarios_cargados": len(usuarios_json),
            "interacciones_cargadas": len(interacciones_json),
            "cuarentena_total": len(cuarentena),
            "ids_huerfanos_distintos": reporte["ids_huerfanos_distintos"],
            "usuarios_sin_consentimiento": reporte["usuarios_sin_consentimiento"],
            "interacciones_sin_consentimiento": reporte["interacciones_de_usuarios_sin_consentimiento"],
            "filas_interaccion_etiqueta": reporte["filas_interaccion_etiqueta"],
            "atipicos": reporte["atipicos_detectados"],
        },
        "usuarios": usuarios_json,
        "interacciones": interacciones_json,
    }
    with open(dir_data / "respaldo_analitico.json", "w", encoding="utf-8") as fh:
        json.dump(respaldo, fh, ensure_ascii=False)


# ============================================================================
# ETAPA 8 · Carga transaccional en TiDB Cloud Starter
# ============================================================================
def conectar_tidb(usar_db: bool = True):
    import certifi
    import pymysql

    host = os.getenv("TIDB_HOST", "").strip()
    port = int(os.getenv("TIDB_PORT", "4000").strip() or "4000")
    user = os.getenv("TIDB_USER", "").strip()
    password = os.getenv("TIDB_PASSWORD", "").strip()
    db_name = os.getenv("TIDB_DB", "community360").strip()

    if not host or not user or not password:
        raise RuntimeError(
            "Faltan variables de entorno de TiDB (TIDB_HOST, TIDB_USER, TIDB_PASSWORD). "
            "Consulta GUIA_BASES_DE_DATOS_PASO_A_PASO.md o usa --sin-nube."
        )

    return pymysql.connect(
        host=host,
        port=port,
        user=user,
        password=password,
        database=db_name if usar_db else None,
        charset="utf8mb4",
        ssl={"ca": certifi.where()},
        autocommit=False,
    )


def aplicar_esquema_sql():
    ruta_sql = RAIZ / "sql" / "schema_tidb.sql"
    lineas_sin_comentarios = []
    for ln in ruta_sql.read_text(encoding="utf-8").splitlines():
        parte = ln.split("--")[0]
        if parte.strip():
            lineas_sin_comentarios.append(parte)
    contenido_limpio = "\n".join(lineas_sin_comentarios)

    con = conectar_tidb(usar_db=False)
    try:
        with con.cursor() as cur:
            for stmt in [s.strip() for s in contenido_limpio.split(";") if s.strip()]:
                cur.execute(stmt)
        con.commit()
    finally:
        con.close()


def _val_sql(v):
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if pd.isna(v):
        return None
    return v


def cargar_tidb(us: pd.DataFrame, it: pd.DataFrame, cuarentena: list, reporte: dict):
    con = conectar_tidb(usar_db=True)
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    b = reporte["bitacora"]

    try:
        with con.cursor() as cur:
            # 1. Registrar corrida en bitacora_etl
            cur.execute(
                """
                INSERT INTO bitacora_etl
                (fecha_ejecucion, recibidos, aceptados, transformados, rechazados)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (ahora, b["recibidos"], b["aceptados"], b["transformados"], b["rechazados"]),
            )
            id_corrida = int(cur.lastrowid)
            reporte["id_corrida"] = id_corrida

            # 2. Catálogos (canal, tema, etiqueta) con INSERT IGNORE
            canales = sorted(
                set(us["plataforma_principal"].dropna().unique()).union(
                    set(it["canal"].dropna().unique())
                )
            )
            temas = sorted(set(TEMAS_BASE).union(set(it["tema"].dropna().unique())))
            etiquetas = sorted(
                set(ETIQUETAS_BASE).union({et for lst in it["_lista_etiquetas"] for et in lst})
            )

            cur.executemany("INSERT IGNORE INTO canal (nombre) VALUES (%s)", [(c,) for c in canales])
            cur.executemany("INSERT IGNORE INTO tema (nombre) VALUES (%s)", [(t,) for t in temas])
            cur.executemany("INSERT IGNORE INTO etiqueta (nombre) VALUES (%s)", [(e,) for e in etiquetas])

            cur.execute("SELECT id_canal, nombre FROM canal")
            mapa_canal = {nombre: int(idc) for idc, nombre in cur.fetchall()}
            cur.execute("SELECT id_tema, nombre FROM tema")
            mapa_tema = {nombre: int(idt) for idt, nombre in cur.fetchall()}
            cur.execute("SELECT id_etiqueta, nombre FROM etiqueta")
            mapa_etiqueta = {nombre: int(ide) for ide, nombre in cur.fetchall()}

            # 3. Tabla usuario (idempotente con ON DUPLICATE KEY UPDATE)
            filas_us = []
            for _, r in us.iterrows():
                filas_us.append((
                    r["id_usuario"],
                    r["alias"],
                    r["fecha_ingreso"],
                    r["ultima_actividad"],
                    _val_sql(r["pais"]),
                    _val_sql(r["estado"]),
                    _val_sql(r["ciudad"]),
                    float(r["latitud"]) if pd.notna(r["latitud"]) else None,
                    float(r["longitud"]) if pd.notna(r["longitud"]) else None,
                    _val_sql(r["zona_horaria"]),
                    r["rango_edad"],
                    r["especie_fursona"],
                    r["interes_principal"],
                    mapa_canal[r["plataforma_principal"]],
                    int(r["es_artista"]),
                    int(r["mensajes_30d"]),
                    int(r["reacciones_30d"]),
                    int(r["eventos_asistidos"]),
                    int(r["comisiones_compradas"]),
                    float(r["sentimiento_promedio"]),
                    r["estatus"],
                    1 if r["consentimiento_datos"] == "si" else 0,
                ))

            cur.executemany(
                """
                INSERT INTO usuario (
                    id_usuario, alias, fecha_ingreso, ultima_actividad,
                    pais, estado, ciudad, latitud, longitud, zona_horaria,
                    rango_edad, especie_fursona, interes_principal, id_canal,
                    es_artista, mensajes_30d, reacciones_30d, eventos_asistidos,
                    comisiones_compradas, sentimiento_promedio, estatus, consentimiento_datos
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                    alias = VALUES(alias),
                    fecha_ingreso = VALUES(fecha_ingreso),
                    ultima_actividad = VALUES(ultima_actividad),
                    pais = VALUES(pais),
                    estado = VALUES(estado),
                    ciudad = VALUES(ciudad),
                    latitud = VALUES(latitud),
                    longitud = VALUES(longitud),
                    zona_horaria = VALUES(zona_horaria),
                    rango_edad = VALUES(rango_edad),
                    especie_fursona = VALUES(especie_fursona),
                    interes_principal = VALUES(interes_principal),
                    id_canal = VALUES(id_canal),
                    es_artista = VALUES(es_artista),
                    mensajes_30d = VALUES(mensajes_30d),
                    reacciones_30d = VALUES(reacciones_30d),
                    eventos_asistidos = VALUES(eventos_asistidos),
                    comisiones_compradas = VALUES(comisiones_compradas),
                    sentimiento_promedio = VALUES(sentimiento_promedio),
                    estatus = VALUES(estatus),
                    consentimiento_datos = VALUES(consentimiento_datos)
                """,
                filas_us,
            )

            # 4. Tabla interaccion + interaccion_etiqueta
            filas_it = []
            filas_ie = []
            ids_it = []
            for _, r in it.iterrows():
                ids_it.append((r["id_interaccion"],))
                filas_it.append((
                    r["id_interaccion"],
                    r["id_usuario"],
                    mapa_canal[r["canal"]],
                    mapa_tema[r["tema"]],
                    r["fecha_hora"],
                    r["tipo"],
                    _val_sql(r["texto"]),
                    float(r["sentimiento"]),
                    r["idioma"],
                    r["dispositivo"],
                    int(r["reacciones_recibidas"]),
                ))
                for et in r["_lista_etiquetas"]:
                    filas_ie.append((r["id_interaccion"], mapa_etiqueta[et]))

            cur.executemany(
                """
                INSERT INTO interaccion (
                    id_interaccion, id_usuario, id_canal, id_tema, fecha_hora,
                    tipo, texto, sentimiento, idioma, dispositivo, reacciones_recibidas
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                    id_usuario = VALUES(id_usuario),
                    id_canal = VALUES(id_canal),
                    id_tema = VALUES(id_tema),
                    fecha_hora = VALUES(fecha_hora),
                    tipo = VALUES(tipo),
                    texto = VALUES(texto),
                    sentimiento = VALUES(sentimiento),
                    idioma = VALUES(idioma),
                    dispositivo = VALUES(dispositivo),
                    reacciones_recibidas = VALUES(reacciones_recibidas)
                """,
                filas_it,
            )

            if ids_it:
                cur.executemany("DELETE FROM interaccion_etiqueta WHERE id_interaccion = %s", ids_it)
            if filas_ie:
                cur.executemany(
                    "INSERT IGNORE INTO interaccion_etiqueta (id_interaccion, id_etiqueta) VALUES (%s, %s)",
                    filas_ie,
                )

            # 5. Guardar 793 huérfanas en interaccion_cuarentena
            cur.executemany(
                """
                INSERT INTO interaccion_cuarentena
                (id_corrida, registro_original, motivo_rechazo, fecha_rechazo)
                VALUES (%s, %s, %s, %s)
                """,
                [
                    (
                        id_corrida,
                        json.dumps(c["registro_original"], ensure_ascii=False),
                        c["motivo_rechazo"][:120],
                        ahora,
                    )
                    for c in cuarentena
                ],
            )

            # Verificaciones obligatorias en TiDB antes de hacer commit
            cur.execute("SELECT COUNT(*) FROM usuario")
            total_us_db = int(cur.fetchone()[0])
            cur.execute("SELECT COUNT(*) FROM interaccion")
            total_it_db = int(cur.fetchone()[0])
            cur.execute("SELECT COUNT(*) FROM interaccion_etiqueta")
            total_ie_db = int(cur.fetchone()[0])

            cur.execute(
                """
                SELECT COUNT(*)
                FROM usuario
                WHERE consentimiento_datos = 0
                  AND (pais IS NOT NULL OR estado IS NOT NULL OR ciudad IS NOT NULL
                       OR latitud IS NOT NULL OR longitud IS NOT NULL OR zona_horaria IS NOT NULL)
                """
            )
            fugas_privacidad = int(cur.fetchone()[0])

            cur.execute(
                """
                SELECT COUNT(*)
                FROM interaccion i
                LEFT JOIN usuario u ON u.id_usuario = i.id_usuario
                WHERE u.id_usuario IS NULL
                """
            )
            huerfanas_en_tabla = int(cur.fetchone()[0])

        con.commit()

        reporte["verificacion_tidb"] = {
            "usuarios_en_tidb": total_us_db,
            "interacciones_en_tidb": total_it_db,
            "filas_interaccion_etiqueta_en_tidb": total_ie_db,
            "sin_consentimiento_con_ubicacion": fugas_privacidad,
            "interacciones_sin_usuario": huerfanas_en_tabla,
        }
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()


# ============================================================================
# ETAPA 9 · Reconstrucción de indicadores en Upstash Redis desde TiDB
# ============================================================================
def reconstruir_redis(reporte: dict):
    import redis

    redis_url = os.getenv("UPSTASH_REDIS_URL", "").strip()
    if not redis_url:
        raise RuntimeError(
            "Falta UPSTASH_REDIS_URL en .env (debe iniciar con rediss://). "
            "Consulta GUIA_BASES_DE_DATOS_PASO_A_PASO.md."
        )

    con = conectar_tidb(usar_db=True)
    try:
        with con.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COUNT(*) AS total,
                    COALESCE(SUM(sentimiento), 0) AS suma,
                    COALESCE(SUM(CASE WHEN sentimiento > 0.05 THEN 1 ELSE 0 END), 0) AS pos,
                    COALESCE(SUM(CASE WHEN sentimiento BETWEEN -0.05 AND 0.05 THEN 1 ELSE 0 END), 0) AS neu,
                    COALESCE(SUM(CASE WHEN sentimiento < -0.05 THEN 1 ELSE 0 END), 0) AS neg
                FROM interaccion
                """
            )
            total, suma, pos, neu, neg = cur.fetchone()

            cur.execute(
                """
                SELECT t.nombre, COUNT(i.id_interaccion) AS conteo
                FROM tema t
                LEFT JOIN interaccion i ON i.id_tema = t.id_tema
                GROUP BY t.id_tema, t.nombre
                """
            )
            temas = {nombre: int(conteo) for nombre, conteo in cur.fetchall()}

            # WEEKDAY() en MySQL/TiDB: 0 = lunes .. 6 = domingo (exacto a especificación)
            cur.execute(
                """
                SELECT WEEKDAY(fecha_hora) AS d,
                       HOUR(fecha_hora) AS h,
                       COUNT(*) AS conteo
                FROM interaccion
                GROUP BY d, h
                """
            )
            calor = {f"{int(d)}:{int(h)}": int(conteo) for d, h, conteo in cur.fetchall()}
    finally:
        con.close()

    r = redis.from_url(redis_url, decode_responses=True)
    try:
        r.ping()
    except redis.exceptions.ConnectionError as exc:
        if "CERTIFICATE_VERIFY_FAILED" in str(exc):
            r = redis.from_url(redis_url, decode_responses=True, ssl_cert_reqs=None)
            r.ping()
        else:
            raise
    pipe = r.pipeline(transaction=True)  # MULTI/EXEC atómico
    pipe.delete("kpi:totales", "zset:temas", "heat:dia:hora")
    pipe.hset(
        "kpi:totales",
        mapping={
            "total": int(total),
            "suma_sentimiento": round(float(suma), 4),
            "positivas": int(pos),
            "neutras": int(neu),
            "negativas": int(neg),
        },
    )
    if temas:
        pipe.zadd("zset:temas", temas)
    if calor:
        pipe.hset("heat:dia:hora", mapping=calor)
    pipe.publish(
        "interacciones",
        json.dumps({"evento": "recarga_etl", "id_corrida": reporte.get("id_corrida")}),
    )
    pipe.execute()

    reporte["verificacion_redis"] = {
        "kpi_totales": {
            "total": int(total),
            "suma_sentimiento": round(float(suma), 4),
            "positivas": int(pos),
            "neutras": int(neu),
            "negativas": int(neg),
        },
        "temas_en_zset": len(temas),
        "celdas_heatmap": len(calor),
    }


def main():
    parser = argparse.ArgumentParser(description="ETL de 9 etapas para COMMUNITY 360 (TiDB + Redis)")
    parser.add_argument(
        "--sin-nube",
        action="store_true",
        help="Ejecuta únicamente las etapas 1 a 7 de limpieza local sin conectar a TiDB ni Redis",
    )
    parser.add_argument(
        "--aplicar-sql",
        action="store_true",
        help="Ejecuta sql/schema_tidb.sql en TiDB Cloud antes de correr la etapa 8",
    )
    args = parser.parse_args()

    ruta_us = localizar_csv("comunidad_virtual_usuarios.csv")
    ruta_it = localizar_csv("comunidad_virtual_1000_interacciones.csv")

    us_crudo = pd.read_csv(ruta_us, encoding="utf-8-sig", dtype=str, keep_default_na=False)
    it_crudo = pd.read_csv(ruta_it, encoding="utf-8-sig", dtype=str, keep_default_na=False)

    reporte = {
        "proyecto": "COMMUNITY 360",
        "arquitectura": "TiDB Cloud Starter (SQL) + Upstash Redis (NoSQL)",
        "fecha_ejecucion_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "modo": "local_sin_nube" if args.sin_nube else "carga_completa_nube",
    }

    us, it = quitar_duplicados(us_crudo, it_crudo, reporte)
    us, it = normalizar_nulos(us, it, reporte)
    us, it = estandarizar(us, it, reporte)
    us, it, rechazos_us, rechazos_it = validar_y_marcar_atipicos(us, it, reporte)
    it = verificar_referencias(us, it, rechazos_it, reporte)
    us, it, cuarentena = aplicar_privacidad(us, it, rechazos_it, reporte)
    exportar(us, it, rechazos_us, cuarentena, reporte)

    if not args.sin_nube:
        if args.aplicar_sql:
            aplicar_esquema_sql()
        cargar_tidb(us, it, cuarentena, reporte)
        reconstruir_redis(reporte)
        with open(RAIZ / "depurados" / "reporte_limpieza.json", "w", encoding="utf-8") as fh:
            json.dump(reporte, fh, ensure_ascii=False, indent=2)

    resumen_consola = {
        "modo": reporte["modo"],
        "usuarios_recibidos": reporte["usuarios_recibidos"],
        "interacciones_recibidas": reporte["interacciones_recibidas"],
        "usuarios_duplicados": reporte["usuarios_duplicados"],
        "interacciones_duplicadas": reporte["interacciones_duplicadas"],
        "usuarios_rechazados_validacion": reporte["usuarios_rechazados_validacion"],
        "interacciones_rechazadas_validacion": reporte["interacciones_rechazadas_validacion"],
        "interacciones_huerfanas_cuarentena": reporte["interacciones_huerfanas"],
        "ids_huerfanos_distintos": reporte["ids_huerfanos_distintos"],
        "usuarios_sin_consentimiento": reporte["usuarios_sin_consentimiento"],
        "interacciones_de_usuarios_sin_consentimiento": reporte["interacciones_de_usuarios_sin_consentimiento"],
        "usuarios_cargables_tidb": reporte["usuarios_cargables"],
        "interacciones_cargables_tidb": reporte["interacciones_cargables"],
        "usuarios_con_interacciones": reporte["usuarios_con_interacciones"],
        "filas_interaccion_etiqueta": reporte["filas_interaccion_etiqueta"],
        "atipicos_detectados": reporte["atipicos_detectados"],
        "bitacora": reporte["bitacora"],
    }
    if "verificacion_tidb" in reporte:
        resumen_consola["verificacion_tidb"] = reporte["verificacion_tidb"]
    if "verificacion_redis" in reporte:
        resumen_consola["verificacion_redis"] = reporte["verificacion_redis"]

    print(json.dumps(resumen_consola, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ERROR ETL] {exc}", file=sys.stderr)
        sys.exit(1)
