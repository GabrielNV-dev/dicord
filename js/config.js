/* ========= CONFIGURAÇÃO DO SEU PROJETO FIREBASE ========= */
export const firebaseConfig = {
  apiKey: "AIzaSyAHIuFJraKDiy-o5F6VQ--4cVcmKEuVyx8",
  authDomain: "appmsg-e557e.firebaseapp.com",
  projectId: "appmsg-e557e",
  storageBucket: "appmsg-e557e.firebasestorage.app",
  messagingSenderId: "728239788298",
  appId: "1:728239788298:web:02eeca9eb3386c6ee46af3"
};

/* ========= WEBRTC =========
   STUN descobre o IP público de cada pessoa e funciona na maioria das redes.
   Em redes mais restritas (4G de algumas operadoras, empresas, NAT simétrico)
   a conexão direta falha: aí é preciso um servidor TURN. Exemplo:
   { urls: "turn:seu-servidor:3478", username: "usuario", credential: "senha" } */
export const rtcConfig = {
  iceServers: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }
  ]
};
