import { initTheme } from "./theme.js";
import { initAuth } from "./auth.js";
import { initFriends, startFriends, stopFriends } from "./friends.js";
import { initChat, openChat, closeChat } from "./chat.js";
import { initCalls, startCalls, stopCalls, hangup } from "./call.js";
import { initSocial, startSocial, stopSocial, goOffline } from "./social.js";
import { initNotify } from "./notify.js";
import { initFx } from "./fx.js";
import { initNav, setTab } from "./nav.js";
import { initSound, stopLoop } from "./sound.js";
import { initVoice } from "./voice.js";

initTheme();
initFx();
initSound();
initNav();
initNotify();
initSocial();
initFriends({ onOpen: openChat, onGone: () => closeChat(), onHome: () => closeChat() });
initChat();
initCalls();
initVoice();
closeChat();

initAuth({
  onLogin() { setTab("online"); startSocial(); startFriends(); startCalls(); },
  onLogout() { stopCalls(); stopLoop("ring"); stopLoop("wait"); closeChat(true); stopFriends(); stopSocial(); },
  beforeLogout: async () => { await hangup(); await goOffline(); }
});
