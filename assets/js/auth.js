import {
  auth,
  db,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  onAuthStateChanged,
  doc,
  setDoc,
  getDoc,
  serverTimestamp
} from "./firebase.js";

const loginForm = document.getElementById("loginForm");
const registerForm = document.getElementById("registerForm");
const authAlert = document.getElementById("authAlert");
const tabLoginBtn = document.getElementById("tabLoginBtn");
const tabRegisterBtn = document.getElementById("tabRegisterBtn");
const linkToRegister = document.getElementById("linkToRegister");
const linkToLogin = document.getElementById("linkToLogin");

function showAlert(msg, isSuccess = false) {
  if (!authAlert) return;
  authAlert.textContent = msg;
  authAlert.classList.remove("hidden", "error-alert", "success-alert");
  authAlert.classList.add(isSuccess ? "success-alert" : "error-alert");
}

function hideAlert() {
  if (!authAlert) return;
  authAlert.classList.add("hidden");
}

function activarTab(modo) {
  hideAlert();
  const isLogin = modo === "login";
  if (tabLoginBtn && tabRegisterBtn) {
    tabLoginBtn.classList.toggle("active", isLogin);
    tabRegisterBtn.classList.toggle("active", !isLogin);
  }
  if (loginForm && registerForm) {
    loginForm.classList.toggle("hidden", !isLogin);
    registerForm.classList.toggle("hidden", isLogin);
  }
}

if (tabLoginBtn) tabLoginBtn.addEventListener("click", () => activarTab("login"));
if (tabRegisterBtn) tabRegisterBtn.addEventListener("click", () => activarTab("register"));
if (linkToRegister) linkToRegister.addEventListener("click", (e) => { e.preventDefault(); activarTab("register"); });
if (linkToLogin) linkToLogin.addEventListener("click", (e) => { e.preventDefault(); activarTab("login"); });

async function asegurarPerfilEnFirestore(user, datosExtra = {}) {
  try {
    const userDocRef = doc(db, "usuarios_autorizados", user.uid);
    const snap = await getDoc(userDocRef);
    if (!snap.exists()) {
      await setDoc(userDocRef, {
        uid: user.uid,
        nombre: datosExtra.nombre || user.displayName || "Administrador",
        negocio: datosExtra.negocio || "Novedades Chilo - Saldos y Segunda",
        email: user.email,
        rol: "administrador",
        activo: true,
        creadoEn: serverTimestamp()
      });
      return true;
    }
    if (snap.data().activo === false) {
      await signOut(auth);
      return false;
    }
    return true;
  } catch (e) {
    console.warn("Aviso al verificar perfil en Firestore:", e.message);
    return true;
  }
}

onAuthStateChanged(auth, async (user) => {
  const isAuthPage = !!document.getElementById("loginForm");
  if (user) {
    const autorizado = await asegurarPerfilEnFirestore(user);
    if (autorizado && isAuthPage) {
      window.location.href = "./dashboard.html";
    }
  } else {
    if (!isAuthPage) {
      window.location.href = "./index.html";
    }
  }
});

if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert();
    const btn = document.getElementById("btnLogin");
    btn.disabled = true;
    btn.textContent = "Entrando...";

    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;

    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const autorizado = await asegurarPerfilEnFirestore(cred.user);
      if (!autorizado) {
        throw new Error("Esta cuenta está desactivada en el sistema.");
      }
      window.location.href = "./dashboard.html";
    } catch (err) {
      let msg = "No se pudo iniciar sesión. Verifica tus datos.";
      if (err.code === "auth/invalid-credential" || err.code === "auth/wrong-password" || err.code === "auth/user-not-found") {
        msg = "Correo o contraseña incorrectos.";
      } else if (err.code === "auth/too-many-requests") {
        msg = "Demasiados intentos. Intenta más tarde.";
      } else if (err.message) {
        msg = err.message;
      }
      showAlert(msg, false);
    } finally {
      btn.disabled = false;
      btn.textContent = "Iniciar sesión";
    }
  });
}

if (registerForm) {
  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert();
    const btn = document.getElementById("btnRegister");

    const nombre = document.getElementById("regNombre").value.trim();
    const negocio = document.getElementById("regNegocio").value.trim() || "Novedades Chilo - Saldos y Segunda";
    const email = document.getElementById("regEmail").value.trim();
    const password = document.getElementById("regPassword").value;
    const confirmPassword = document.getElementById("regConfirmPassword").value;

    if (password.length < 6) {
      showAlert("La contraseña debe tener al menos 6 caracteres.", false);
      return;
    }

    if (password !== confirmPassword) {
      showAlert("Las contraseñas no coinciden.", false);
      return;
    }

    btn.disabled = true;
    btn.textContent = "Creando cuenta...";

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: nombre });
      await asegurarPerfilEnFirestore(cred.user, { nombre, negocio });

      const currentCfg = JSON.parse(localStorage.getItem("nc_business_cfg") || "{}");
      localStorage.setItem("nc_business_cfg", JSON.stringify({
        nombre: negocio,
        direccion: currentCfg.direccion || "Calle Principal #123",
        telefono: currentCfg.telefono || "Tel: 000-000-0000",
        pie: currentCfg.pie || "¡Gracias por su preferencia!"
      }));

      window.location.href = "./dashboard.html";
    } catch (err) {
      let msg = "Error al crear la cuenta.";
      if (err.code === "auth/email-already-in-use") {
        msg = "Este correo ya está registrado. Inicia sesión.";
      } else if (err.code === "auth/invalid-email") {
        msg = "El formato del correo electrónico no es válido.";
      } else if (err.code === "auth/weak-password") {
        msg = "La contraseña es muy débil (mínimo 6 caracteres).";
      } else if (err.message) {
        msg = err.message;
      }
      showAlert(msg, false);
    } finally {
      btn.disabled = false;
      btn.textContent = "Crear cuenta";
    }
  });
}
