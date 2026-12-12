import { initAudioExtras } from "./audio.js";
import { initTheme } from "./theme.js";
import { initWallpaper } from "./wallpaper.js";
import { initDesktopDownload } from "./desktop.js";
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
import { initSoundboard, stopSoundboard } from "./soundboard.js";
import { initGroups, startGroups, stopGroups } from "./groups.js";
import { initServers, startServers, stopServers } from "./servers.js";
import { initProfileView } from "./profile-view.js";
import { initStats, startStats, stopStats, flush as flushStats } from "./stats.js";
import { initGame } from "./game/gameUI.js";
import { startGame, stopGame } from "./game/gameService.js";
import { initActivities, startActivities, stopActivities } from "./activity.js";

initTheme();
initWallpaper();
initDesktopDownload();
initFx();
initSound();
initNav();
initNotify();
initSocial();
initStats();
initFriends({ onOpen: openChat, onGone: () => closeChat(), onHome: () => closeChat() });
initChat();
initCalls();
initVoice();
initSoundboard();
initGroups();
initServers();
initProfileView();
initActivities();
initGame();
initAudioExtras();
closeChat();

initAuth({
  onLogin() { setTab("online"); startSocial(); startFriends(); startCalls(); startGroups(); startServers(); startActivities(); startStats(); startGame(); },
  onLogout() { stopGame(); stopStats(); stopActivities(); stopSoundboard(); stopServers(); stopGroups(); stopCalls(); stopLoop("ring"); stopLoop("wait"); closeChat(true); stopFriends(); stopSocial(); },
  beforeLogout: async () => { await hangup(); await flushStats(); await goOffline(); }
});
