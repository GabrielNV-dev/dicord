import { auth, db } from "./firebase.js";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast } from "./utils.js";
import { state } from "./state.js";

let signingUp = false;
let mode = "login";
let hooks = {};

const authError = e => ({
  "auth/invalid-credential": "E-mail ou senha incorretos.",
  "auth/email-already-in-use": "Este e-mail já está cadastrado.",
  "auth/weak-password": "A senha precisa ter pelo menos 6 caracteres.",
  "auth/invalid-email": "E-mail inválido.",
  "auth/user-not-found": "E-mail ou senha incorretos.",
  "auth/wrong-password": "E-mail ou senha incorretos.",
  "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente de novo.",
  "auth/network-request-failed": "Sem conexão com a internet. Verifique e tente de novo.",
  "auth/user-disabled": "Esta conta foi desativada.",
  "auth/operation-not-allowed": "Login por e-mail não está ativado neste projeto."
}[e.code] || e.message || "Algo deu errado. Tente de novo.");

/**
 * hooks.onLogin()       – chamado depois que o perfil é carregado
 * hooks.onLogout()      – chamado quando a sessão termina
 * hooks.beforeLogout()  – chamado antes de sair (ex.: encerrar chamada)
 */
export function initAuth(h) {
  hooks = h;

  $("sw-btn").onclick = () => {
    mode = mode === "login" ? "signup" : "login";
    const s = mode === "signup";
    $("f-user").classList.toggle("hidden", !s);
    $("auth-btn").textContent = s ? "Criar conta" : "Entrar";
    $("auth-sub").textContent = s ? "Crie sua conta em poucos segundos." : "Entre para falar com seus amigos.";
    $("forgot").classList.toggle("hidden", s);
    $("sw-text").textContent = s ? "Já tem conta?" : "Ainda não tem conta?";
    $("sw-btn").textContent = s ? "Entrar" : "Criar conta";
    $("auth-err").textContent = "";
  };

  $("pass-show").onclick = () => {
    const show = $("pass").type === "password";
    $("pass").type = show ? "text" : "password";
    $("pass-show").textContent = show ? "Ocultar" : "Mostrar";
    $("pass-show").setAttribute("aria-pressed", String(show));
  };
  $("forgot").onclick = async () => {
    const email = $("email").value.trim();
    if (!email) { $("auth-err").textContent = "Digite seu e-mail acima primeiro."; return $("email").focus(); }
    try {
      await sendPasswordResetEmail(auth, email);
      $("auth-err").textContent = "";
      toast("Se o e-mail estiver cadastrado, você receberá o link para trocar a senha.", 6000);
    } catch (e) { $("auth-err").textContent = authError(e); }
  };

  $("auth-form").onsubmit = async ev => {
    ev.preventDefault();
    $("auth-err").textContent = "";
    const email = $("email").value.trim(), pass = $("pass").value;
    const go = $("auth-btn");
    if (go.disabled) return;
    go.disabled = true;
    try {
      if (mode === "login") {
        await signInWithEmailAndPassword(auth, email, pass);
      } else {
        const username = $("username").value.trim();
        if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) throw { message: "Usuário: 3 a 20 letras, números ou _." };
        const key = username.toLowerCase();
        signingUp = true;
        const cred = await createUserWithEmailAndPassword(auth, email, pass);
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, "usernames", key), { uid: cred.user.uid });
          batch.set(doc(db, "users", cred.user.uid), { username, usernameLower: key, createdAt: serverTimestamp() });
          await batch.commit();
        } catch (e) {
          await cred.user.delete();   // nome já usado: desfaz a conta
          throw { message: "Esse nome de usuário já está em uso." };
        }
        signingUp = false;
        await start(cred.user);
      }
    } catch (e) { signingUp = false; $("auth-err").textContent = authError(e); }
    finally { go.disabled = false; }
  };

  onAuthStateChanged(auth, async user => {
    if (signingUp) return;
    if (!user) stop();
    else await start(user);
    $("splash")?.classList.add("out");
  });

  $("logout").onclick = async () => {
    try { await hooks.beforeLogout?.(); } catch (e) { console.warn(e); }
    signOut(auth);
  };
}

async function start(user) {
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists()) { $("auth-err").textContent = "Perfil não encontrado."; return signOut(auth); }
  state.me = { uid: user.uid, username: snap.data().username };
  $("auth").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("me-name").textContent = state.me.username;
  avatar($("me-av"), state.me.username);
  hooks.onLogin?.();
}

function stop() {
  hooks.onLogout?.();
  state.me = null;
  state.current = null;
  $("app").classList.add("hidden");
  $("app").classList.remove("chatting");
  $("auth").classList.remove("hidden");
  $("pass").value = "";
}
