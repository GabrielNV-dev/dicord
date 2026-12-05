import { initTheme } from "./theme.js";
import { initAuth } from "./auth.js";
import { initFriends, startFriends, stopFriends } from "./friends.js";
import { initChat, openChat, closeChat } from "./chat.js";
import { initCalls, startCalls, stopCalls, hangup } from "./call.js";

initTheme();
initFriends({ onOpen: openChat });
initChat();
initCalls();

initAuth({
  onLogin() { startFriends(); startCalls(); },
  onLogout() { stopCalls(); closeChat(); stopFriends(); },
  beforeLogout: hangup
});
