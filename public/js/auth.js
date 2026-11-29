(function () {
  const CLAVE_TOKEN = 'c360_uziel_token';
  const CLAVE_USUARIO = 'c360_uziel_usuario';

  function obtenerToken() {
    return sessionStorage.getItem(CLAVE_TOKEN);
  }

  function obtenerUsuario() {
    try {
      const crudo = sessionStorage.getItem(CLAVE_USUARIO);
      return crudo ? JSON.parse(crudo) : null;
    } catch (_) {
      return null;
    }
  }

  function guardarSesion(token, usuario) {
    sessionStorage.setItem(CLAVE_TOKEN, token);
    sessionStorage.setItem(CLAVE_USUARIO, JSON.stringify(usuario));
  }

  function limpiarSesion() {
    sessionStorage.removeItem(CLAVE_TOKEN);
    sessionStorage.removeItem(CLAVE_USUARIO);
  }

  async function cerrarSesion() {
    const token = obtenerToken();
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
          },
          body: '{}'
        });
      } catch (_) {}
    }
    limpiarSesion();
    window.location.replace('/login.html');
  }

  async function peticionApi(ruta, opciones = {}) {
    const token = obtenerToken();
    const cabeceras = Object.assign(
      { 'Content-Type': 'application/json' },
      opciones.headers || {}
    );
    if (token) {
      cabeceras['Authorization'] = 'Bearer ' + token;
    }

    const respuesta = await fetch(
      ruta,
      Object.assign({ cache: 'no-store' }, opciones, { headers: cabeceras })
    );
    let cuerpo = null;
    try {
      cuerpo = await respuesta.json();
    } catch (_) {
      cuerpo = null;
    }

    if (respuesta.status === 401 && ruta !== '/api/auth/login') {
      limpiarSesion();
      window.location.replace('/login.html');
      throw new Error('Sesión expirada o revocada');
    }

    if (!respuesta.ok) {
      const msg = cuerpo && cuerpo.error ? cuerpo.error : 'Error HTTP ' + respuesta.status;
      throw new Error(msg);
    }

    return cuerpo;
  }

  async function verificarSesionActiva() {
    const token = obtenerToken();
    if (!token) {
      window.location.replace('/login.html');
      return null;
    }
    try {
      const data = await peticionApi('/api/auth/me');
      if (data && data.usuario) {
        sessionStorage.setItem(CLAVE_USUARIO, JSON.stringify(data.usuario));
        return data.usuario;
      }
      limpiarSesion();
      window.location.replace('/login.html');
      return null;
    } catch (_) {
      limpiarSesion();
      window.location.replace('/login.html');
      return null;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const formLogin = document.getElementById('form-login');
    if (!formLogin) return;

    if (obtenerToken()) {
      peticionApi('/api/auth/me')
        .then(() => window.location.replace('/dashboard.html'))
        .catch(() => limpiarSesion());
    }

    const inputUsuario = document.getElementById('input-usuario');
    const inputPassword = document.getElementById('input-password');
    const btnMostrar = document.getElementById('btn-mostrar-clave');
    const btnEntrar = document.getElementById('btn-entrar');
    const textoBtn = document.getElementById('texto-btn-login');
    const spinner = document.getElementById('spinner-login');
    const alerta = document.getElementById('alerta-login');

    if (btnMostrar && inputPassword) {
      const svgVer = document.getElementById('svg-ojo-ver');
      const svgOcultar = document.getElementById('svg-ojo-ocultar');
      btnMostrar.addEventListener('mousedown', (e) => e.preventDefault());
      btnMostrar.addEventListener('click', () => {
        const ver = inputPassword.type === 'password';
        inputPassword.type = ver ? 'text' : 'password';
        if (svgVer && svgOcultar) {
          svgVer.classList.toggle('oculto', ver);
          svgOcultar.classList.toggle('oculto', !ver);
        }
      });
    }

    formLogin.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alerta.classList.add('oculto');

      const usuario = inputUsuario.value.replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ').trim();
      const password = inputPassword.value.replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ').trim();

      if (!usuario || !password) {
        alerta.textContent = 'Ingresa tu usuario o correo institucional y tu contraseña.';
        alerta.classList.remove('oculto');
        return;
      }

      btnEntrar.disabled = true;
      if (spinner) spinner.classList.remove('oculto');
      if (textoBtn) textoBtn.textContent = 'Validando sesión...';

      try {
        const resp = await peticionApi('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ usuario, password })
        });
        guardarSesion(resp.token, resp.usuario);
        window.location.replace('/dashboard.html');
      } catch (err) {
        alerta.textContent = err.message || 'No fue posible iniciar sesión.';
        alerta.classList.remove('oculto');
        btnEntrar.disabled = false;
        if (spinner) spinner.classList.add('oculto');
        if (textoBtn) textoBtn.textContent = 'Entrar al panel';
      }
    });
  });

  window.C360Auth = {
    obtenerToken,
    obtenerUsuario,
    cerrarSesion,
    peticionApi,
    verificarSesionActiva
  };
})();
