/* ========= CONFIGURAÇÃO DO SEU PROJETO FIREBASE ========= */
export const firebaseConfig = {
  apiKey: "AIzaSyAHIuFJraKDiy-o5F6VQ--4cVcmKEuVyx8",
  authDomain: "appmsg-e557e.firebaseapp.com",
  projectId: "appmsg-e557e",
  storageBucket: "appmsg-e557e.firebasestorage.app",
  messagingSenderId: "728239788298",
  appId: "1:728239788298:web:02eeca9eb3386c6ee46af3"
};

/* ========= GIFs (KLIPY) =========
   Sem chave, o seletor mostra só os GIFs do próprio Papo (pasta assets/gifs).
   Para buscar milhões de GIFs, crie uma chave grátis em https://partner.klipy.com
   e cole abaixo. A chave de teste tem limite de chamadas; depois peça a de produção
   no mesmo painel. Atenção: o que está neste arquivo é visível para quem usa o site. */
export const KLIPY_KEY = "";

/* ========= WEBRTC =========
   STUN descobre o IP público de cada pessoa, mas NÃO atravessa todo tipo de rede
   (4G/5G de várias operadoras, Wi-Fi de empresa/escola, NAT simétrico). Nesses casos
   a chamada fica em "Conectando…" e cai: é preciso um servidor TURN, que retransmite
   o áudio/vídeo.

   Opção grátis (20 GB/mês): crie uma conta em https://metered.ca/tools/openrelay/ ,
   pegue a API key e o subdomínio do seu app, e preencha abaixo. */
export const TURN = {
  appName: "",   // ex.: "meuapp"  (de https://meuapp.metered.live)
  apiKey: ""     // a API key do painel da Metered
};

const STUN = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];

/* Se você já tem seu próprio TURN, coloque aqui, por exemplo:
   { urls: "turn:seu-servidor:3478", username: "usuario", credential: "senha" } */
const EXTRA_ICE_SERVERS = [];

let cached = null;
export async function getRtcConfig() {
  if (cached) return cached;
  let iceServers = [...STUN, ...EXTRA_ICE_SERVERS];
  if (TURN.appName && TURN.apiKey) {
    try {
      const r = await fetch(`https://${TURN.appName}.metered.live/api/v1/turn/credentials?apiKey=${TURN.apiKey}`);
      if (!r.ok) throw new Error("HTTP " + r.status);
      iceServers = [...iceServers, ...(await r.json())];
    } catch (e) {
      console.warn("Não foi possível obter credenciais TURN:", e);
    }
  }
  cached = { iceServers, iceCandidatePoolSize: 4 };
  return cached;
}
