import { initTheme } from "./theme.js";
import { initAuth } from "./auth.js";
import { initFriends, startFriends, stopFriends } from "./friends.js";
import { initChat, openChat, closeChat } from "./chat.js";
import { initCalls, startCalls, stopCalls, hangup } from "./call.js";
import { initSocial, startSocial, stopSocial, goOffline } from "./social.js";
import { initNotify } from "./notify.js";
import { initFx } from "./fx.js";

initTheme();
initFx();
initNotify();
initSocial();
initFriends({ onOpen: openChat, onGone: () => closeChat() });
initChat();
initCalls();
closeChat();

initAuth({
  onLogin() { startSocial(); startFriends(); startCalls(); },
  onLogout() { stopCalls(); closeChat(true); stopFriends(); stopSocial(); },
  beforeLogout: async () => { await hangup(); await goOffline(); }
});
