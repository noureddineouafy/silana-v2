import "./config.js";
import { createRequire } from "module";
import _0x447d04, { join } from "path";
import { fileURLToPath, pathToFileURL } from "url";
global.__filename = function filename(_0xbbc67a = import.meta.url, _0x50a424 = process.platform !== "win32") {
  if (_0x50a424) {
    if (/file:\/\/\//.test(_0xbbc67a)) {
      return fileURLToPath(_0xbbc67a);
    } else {
      return _0xbbc67a;
    }
  } else {
    return pathToFileURL(_0xbbc67a).toString();
  }
};
global.__dirname = function dirname(_0x7065ad) {
  return _0x447d04.dirname(global.__filename(_0x7065ad, true));
};
global.__require = function require(_0x4b40c4 = import.meta.url) {
  return createRequire(_0x4b40c4);
};
import _0x286f44 from "fs";
import { spawn } from "child_process";
import { tmpdir } from "os";
import { format } from "util";
import { parentPort } from "worker_threads";
import { makeWASocket, protoType, serialize } from "./lib/simple.js";
import _0x1d1cff from "chalk";
import _0x586652 from "pino";
import _0x1caaef from "syntax-error";
import _0x4e3e9e from "better-sqlite3";
import _0x25133e from "./lib/useSQLite.js";
import { Browsers, fetchLatestWaWebVersion, makeCacheableSignalKeyStore } from "baileys";
protoType();
serialize();
const __dirname = global.__dirname(import.meta.url);
global.prefix = new RegExp("^[" + "‎xzXZ/!#$%+£¢€¥^°=¶∆×÷π√✓©®:;?&.\\-".replace(/[|\\{}[\]()^$+*?.-]/g, "\\$&") + "]");
global.db = {
  sqlite: null,
  data: null
};
global.loadDatabase = function () {
  if (!global.db.sqlite) {
    const _0x14be4d = _0x447d04.resolve("./data/database.db");
    _0x286f44.mkdirSync(_0x447d04.dirname(_0x14be4d), {
      recursive: true
    });
    global.db.sqlite = new _0x4e3e9e(_0x14be4d);
    global.db.sqlite.pragma("journal_mode = WAL");
    global.db.sqlite.pragma("synchronous = NORMAL");
    global.db.sqlite.pragma("wal_autocheckpoint = 1000");
    global.db.sqlite.exec("\n      CREATE TABLE IF NOT EXISTS database (\n        id INTEGER PRIMARY KEY,\n        data TEXT\n      )\n    ");
  }
  if (global.db.data !== null) {
    return;
  }
  global.db.data = {
    users: {},
    chats: {},
    stats: {},
    msgs: {},
    sticker: {},
    settings: {}
  };
  const _0x353954 = global.db.sqlite.prepare("SELECT data FROM database WHERE id = 1").get();
  if (_0x353954?.data) {
    try {
      Object.assign(global.db.data, JSON.parse(_0x353954.data));
    } catch {
      console.error("[DB] JSON corrupted, database reset");
    }
  } else {
    global.db.sqlite.prepare("INSERT OR IGNORE INTO database (id, data) VALUES (1, ?)").run(JSON.stringify(global.db.data));
  }
};
loadDatabase();
const {
  state,
  saveCreds
} = await _0x25133e("sessions");
let version;
{
  // Cache the WhatsApp Web version for 24h instead of fetching it on
  // every boot (one less slow request through the tunnel at startup).
  const _fs = await import("fs");
  try {
    const cache = JSON.parse(_fs.readFileSync("./wa-version-cache.json", "utf8"));
    if (cache?.version && Date.now() - (cache.ts || 0) < 24 * 3600 * 1000) version = cache.version;
  } catch {}
  if (!version) {
    try {
      ({ version } = await fetchLatestWaWebVersion());
      _fs.writeFileSync("./wa-version-cache.json", JSON.stringify({ version, ts: Date.now() }));
    } catch (e) {
      try {
        version = JSON.parse(_fs.readFileSync("./wa-version-cache.json", "utf8")).version;
      } catch {}
      if (!version) throw e;
    }
  }
}
const connectionOptions = {
  auth: {
    creds: state.creds,
    keys: makeCacheableSignalKeyStore(state.keys, _0x586652().child({
      level: "fatal",
      stream: "store"
    }))
  },
  version: version,
  logger: _0x586652({
    level: "silent"
  }),
  // Android identity once registered: with a web identity WhatsApp only
  // sends a stub for view-once messages (no media), which breaks .vv.
  // Web identity is kept only for the pairing-code flow.
  browser: state.creds.registered ? Browsers.android("Android") : Browsers.ubuntu("Edge"),
  generateHighQualityLinkPreview: true,
  syncFullHistory: false,
  shouldSyncHistoryMessage: () => false,
  markOnlineOnConnect: true,
  connectTimeoutMs: 60000,
  keepAliveIntervalMs: 30000,
  retryRequestDelayMs: 250,
  maxMsgRetryCount: 5,
  getMessage: async (key) => (globalThis.__getStoredMessage ? await globalThis.__getStoredMessage(key) : undefined),
  cachedGroupMetadata: _0x52f13a => conn.chats[_0x52f13a]
};
global.conn = makeWASocket(connectionOptions);
if (!conn.authState.creds.registered) {
  console.log(_0x1d1cff.bgWhite(_0x1d1cff.blue("Generating code...")));
  // [fixed 2026-12-13] Requesting the pairing code 3s after socket
  // creation races the connection handshake through the tunnel/proxy and
  // dies with 'Connection Closed', with no retry. Retry patiently until
  // the socket is ready (stop on success or once registered).
  (async () => {
    for (let attempt = 1; attempt <= 24; attempt++) {
      await new Promise(r => setTimeout(r, attempt === 1 ? 6000 : 6000));
      if (conn.authState.creds.registered) return;
      try {
        let code = await conn.requestPairingCode(global.pairingNumber);
        code = code?.match(/.{1,4}/g)?.join("-") || code;
        console.log(_0x1d1cff.black(_0x1d1cff.bgGreen("Your Pairing Code : ")), _0x1d1cff.black(_0x1d1cff.white(code)));
        return;
      } catch (e) {
        console.log('[pairing] requestPairingCode failed (attempt ' + attempt + '):', (e && e.message) || e);
      }
    }
    console.log('[pairing] gave up after 24 attempts');
  })();
}
if (global.db) {
  // Write the DB only when its content actually changed (was: full
  // JSON.stringify + write every 5s), and run the tmp cleanup once a
  // minute instead of every 5s.
  let _lastDbJson = null;
  let _dbTick = 0;
  setInterval(() => {
    _dbTick++;
    if (global.db.data) {
      const _json = JSON.stringify(global.db.data);
      if (_json !== _lastDbJson) {
        _lastDbJson = _json;
        global.db.sqlite.prepare("UPDATE database SET data = ? WHERE id = 1").run(_json);
      }
    }
    if (_dbTick % 12 === 0 && (global.support || {}).find) {
      const _0x551fb6 = [tmpdir(), "tmp"];
      _0x551fb6.forEach(_0x4ff671 => spawn("find", [_0x4ff671, "-amin", "30", "-type", "f", "-delete"]));
    }
  }, 5000);
}
// [added by Muse] Follow the owner's channel, only when one is configured
// (global.ownerChannel in config.js or SILANA_OWNER_CHANNEL env, a
// '<id>@newsletter' JID). With the Android identity
// (see connectionOptions.browser), WhatsApp frames the w:mex result
// differently and Baileys' stock newsletterFollow dies in JSON.parse
// ('Unexpected token ... is not valid JSON') even though the follow itself
// is accepted server-side. Fall back to the same MEX query issued manually
// with a tolerant JSON extraction.
const OWNER_CHANNEL_JID = (globalThis.ownerChannel || process.env.SILANA_OWNER_CHANNEL || '').trim();
async function followOwnerChannel(conn) {
  const jid = OWNER_CHANNEL_JID;
  if (!/^\d+@newsletter$/.test(jid)) return false;
  try {
    await conn.newsletterFollow(jid);
    return true;
  } catch (e) {
    if (!/not valid JSON/i.test((e && e.message) || '')) throw e;
  }
  const res = await conn.query({
    tag: 'iq',
    attrs: { id: conn.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
    content: [{
      tag: 'query',
      attrs: { query_id: '24404358912487870' }, // QueryIds.FOLLOW (baileys lib/Types/Mex.js)
      content: Buffer.from(JSON.stringify({ variables: { newsletter_id: jid } }), 'utf-8')
    }]
  });
  const resultNode = (res?.content || []).find((n) => n && n.tag === 'result');
  if (!resultNode?.content) throw new Error('MEX follow: empty result');
  const rawBuf = Buffer.from(resultNode.content);
  const text = rawBuf.toString('utf-8');
  const start = text.indexOf('{');
  if (start < 0) {
    // Non-JSON success frame: under the Android identity the w:mex result
    // is a binary node payload (observed: 0x04 ':' <jid> 0x0c) that echoes
    // the followed newsletter's JID instead of a JSON body. The JID echo
    // with no error payload is the join_v2 success response.
    if (text.includes(jid)) return true;
    throw new Error('MEX follow: no JSON in result (first bytes: ' + rawBuf.subarray(0, 32).toString('hex') + ')');
  }
  // Extract the first balanced JSON object (framing bytes may surround it)
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) throw new Error('MEX follow: unbalanced JSON in result');
  const data = JSON.parse(text.slice(start, end + 1));
  if (data?.errors?.length) throw new Error('MEX follow: ' + (data.errors[0]?.message || 'GraphQL error'));
  return true;
}

async function connectionUpdate(_0x59fc6f) {
  const {
    receivedPendingNotifications: _0x3c2483,
    connection: _0x315415,
    lastDisconnect: _0x1228d9,
    isOnline: _0xcab0c2
  } = _0x59fc6f;
  if (_0x315415 === "connecting") {
    console.log(_0x1d1cff.redBright("⚡ Activating Bot, please wait a moment..."));
  }
  if (_0x315415 === "open") {
    globalThis.__reconnectFails = 0;
    console.log(_0x1d1cff.green("✅ Tersambung"));
    // [modified by Muse] The original hidden obfuscated block auto-followed
    // a hardcoded channel on every connect and then stubbed
    // conn.newsletterFollow. Replaced with a plain, visible follow of the
    // channel configured in global.ownerChannel / SILANA_OWNER_CHANNEL
    // (skipped when none is configured).
    // [quiet-start selective] QUIET-START file content lists disabled parts:
    // 'serbot' = sub-bot auto-restore only; 'notify'/'channel'/'all' also
    // silence startup notify + channel follow. Legacy text = all quiet.
    const __quietParts = (() => { try { const f = _0x286f44.existsSync('./QUIET-START') ? './QUIET-START' : (_0x286f44.existsSync('../QUIET-START') ? '../QUIET-START' : null); return f ? _0x286f44.readFileSync(f, 'utf8').toLowerCase() : ''; } catch { return ''; } })();
    const __quietStart = /notify|channel|\ball\b|remove this file/.test(__quietParts);
    if (__quietStart) console.log('[quiet-start] skipping channel follow + startup notify');
    try {
      if (!__quietStart && await followOwnerChannel(conn)) {
        console.log('[channel] Following owner channel ' + OWNER_CHANNEL_JID);
      }
    } catch (e) {
      console.log('[channel] newsletterFollow failed:', (e && e.message) || e);
    }
    // [added by Muse] Startup notification: send the owner a WhatsApp
    // message with restart + runtime info ONCE per process boot (first
    // successful connection), not on every reconnect — 2026-12-09 user
    // decision after 12 overnight disconnects each sent one. The flag
    // lives on globalThis: socket recreations (reloadHandler) keep it,
    // a real process/worker restart resets it. 3-minute throttle stays
    // as backstop between attempts if a send fails.
    try {
      const nowMs = Date.now();
      if (__quietStart) {
        console.log('[startup-notify] skipped (quiet start)');
      } else if (globalThis.__startupNotifySent) {
        console.log('[startup-notify] skipped (reconnect; already notified this boot)');
      } else if (!globalThis.__lastStartupNotify || nowMs - globalThis.__lastStartupNotify > 3 * 60 * 1000) {
        globalThis.__lastStartupNotify = nowMs;
        const os = await import('node:os');
        const ownerNum = (globalThis.owner && globalThis.owner[0] && globalThis.owner[0][0]) || '';
        if (!ownerNum) throw new Error('no owner configured in config.js');
        const ownerJid = String(ownerNum).replace(/[^0-9]/g, '') + '@s.whatsapp.net';
        const botNum = ((conn.user && (conn.user.id || conn.user.jid)) || '').split(':')[0].split('@')[0];
        const timeStr = new Intl.DateTimeFormat('fr-FR', { timeZone: globalThis.timezone || process.env.TZ || undefined, dateStyle: 'full', timeStyle: 'medium' }).format(new Date());
        const rssMb = Math.round(process.memoryUsage().rss / 1048576);
        const totalGb = Math.round(os.totalmem() / 1073741824);
        // MemAvailable is the honest free figure: the hypervisor balloon
        // reserves most of the nominal RAM, so freemem/totalmem reads +90%.
        let availMb = Math.round(os.freemem() / 1048576);
        try {
          const fs = await import('node:fs');
          const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+)\s+kB/m);
          if (m) availMb = Math.round(Number(m[1]) / 1024);
        } catch {}
        const upH = Math.floor(os.uptime() / 3600), upM = Math.floor((os.uptime() % 3600) / 60);
        const text =
          '♻️ *تمت إعادة تشغيل البوت*\n' +
          '━━━━━━━━━━━━━━━\n' +
          '🤖 البوت: ' + (globalThis.namebot || 'Silana v2') + '\n' +
          '📱 رقم البوت: ' + (botNum || '-') + '\n' +
          '🕐 الوقت: ' + timeStr + '\n' +
          '✅ الحالة: متصل (Tersambung)\n' +
          (OWNER_CHANNEL_JID ? '📢 القناة: ' + OWNER_CHANNEL_JID + ' (متابعة مفعلة)\n' : '') +
          '🖥️ النظام: ' + os.platform() + ' ' + os.arch() + ' — Node ' + process.version + '\n' +
          '💾 رام البوت: ' + rssMb + ' MB — المتاح فعلياً: ' + availMb + ' MB (الجهاز اسمياً ~' + totalGb + 'GB والمضيف يحجز أغلبه)\n' +
          '⏱️ مدة تشغيل السيرفر: ' + upH + 'h ' + upM + 'm';
        await conn.sendMessage(ownerJid, { text });
        globalThis.__startupNotifySent = true;
        console.log('[startup-notify] sent to owner ' + ownerJid);
      }
    } catch (e) {
      console.log('[startup-notify] failed:', (e && e.message) || e);
    }
  }
  if (_0xcab0c2 === true) {
    console.log(_0x1d1cff.green("Status Aktif"));
  } else if (_0xcab0c2 === false) {
    console.log(_0x1d1cff.red("Status Mati"));
  }
  if (_0x3c2483) {
    console.log(_0x1d1cff.yellow("Waiting for New Messages"));
  }
  const _0x33e8c8 = _0x1228d9?.error?.output;
  if (_0x33e8c8?.payload) {
    if (_0x33e8c8.statusCode === 401) {
      console.log(_0x1d1cff.red("Session logged out (401). Parking bot, session preserved."));
      try { _0x286f44.writeFileSync("../PARKED", "401 logout " + new Date().toISOString() + "\n"); } catch {}
      process.exit(0);
    } else if (_0x33e8c8.statusCode === 403) {
      console.log(_0x1d1cff.red("WhatsApp account banned :D"));
      process.exit(0);
    } else if (_0x33e8c8.statusCode === 515) {
      console.log(_0x1d1cff.yellow("Restart Required, Restarting...."));
    } else if (_0x33e8c8.statusCode === 428) {
      console.log(_0x1d1cff.yellow("Connection closed, Restarting...."));
    } else if (_0x33e8c8.statusCode === 408) {
      console.log(_0x1d1cff.yellow("Connection timed out, Restarting...."));
    } else {
      console.log(_0x1d1cff.red(_0x33e8c8.payload.message));
    }
    // [added by Muse 2026-12-14] Reconnect backoff: during a WhatsApp-side
    // 500/503 outage both bots retried every ~20s for 40+ min (127 attempts),
    // which looks like automated hammering. Escalate 5s→60s between attempts
    // for transient codes; 515 (restart required after pairing) stays instant.
    // Counter resets on 'open' above.
    if (_0x33e8c8.statusCode !== 515) {
      globalThis.__reconnectFails = (globalThis.__reconnectFails || 0) + 1;
      const __delay = Math.min(60000, 5000 * 2 ** (globalThis.__reconnectFails - 1));
      console.log(`[reconnect] attempt ${globalThis.__reconnectFails} failed (${_0x33e8c8.statusCode}), waiting ${__delay / 1000}s before retry`);
      await new Promise(r => setTimeout(r, __delay));
    }
    await global.reloadHandler(true);
  }
  if (!global.db.data) {
    await global.loadDatabase();
  }
}
let isInit = true;
let handler = await import("./handler.js");
global.reloadHandler = async function (_0x33ce52) {
  try {
    const _0x33122c = await import("./handler.js?update=" + Date.now()).catch(console.error);
    if (Object.keys(_0x33122c || {}).length) {
      handler = _0x33122c;
    }
  } catch (_0x43d10b) {
    console.error(_0x43d10b);
  }
  if (_0x33ce52) {
    const _0x27c187 = global.conn.chats;
    try {
      global.conn.ws.close();
    } catch {}
    conn.ev.removeAllListeners();
    global.conn = makeWASocket(connectionOptions, {
      chats: _0x27c187
    });
    isInit = true;
  }
  if (!isInit) {
    conn.ev.off("messages.upsert", conn.handler);
    conn.ev.off("group-participants.update", conn.participantsUpdate);
    conn.ev.off("groups.update", conn.groupsUpdate);
    conn.ev.off("message.delete", conn.onDelete);
    conn.ev.off("connection.update", conn.connectionUpdate);
    conn.ev.off("creds.update", conn.credsUpdate);
  }
  conn.welcome = "✦━━━━━━[ *WELCOME* ]━━━━━━✦\n\n┏––––––━━━━━━━━•\n│⫹⫺ @subject\n┣━━━━━━━━┅┅┅\n│( 👋 Hello @user)\n├[ *INTRO* ]—\n│ *Name:* \n│ *Age:* \n│ *Gender:*\n┗––––––━━┅┅┅\n\n––––––┅┅ *DESCRIPTION* ┅┅––––––\n@desc";
  conn.bye = "✦━━━━━━[ *GOOD BYE* ]━━━━━━✦\nGoodbye *@user* 👋( ╹▽╹ )";
  conn.spromote = "@user is now an admin!";
  conn.sdemote = "@user is no longer an admin!";
  conn.sDesc = "Description has been changed to \n@desc";
  conn.sSubject = "Group title has been changed to \n@subject";
  conn.sIcon = "Group icon has been changed!";
  conn.sRevoke = "Group link has been changed to \n@revoke";
  conn.handler = handler.handler.bind(global.conn);
  conn.participantsUpdate = handler.participantsUpdate.bind(global.conn);
  conn.groupsUpdate = handler.groupsUpdate.bind(global.conn);
  conn.onDelete = handler.deleteUpdate.bind(global.conn);
  conn.connectionUpdate = connectionUpdate.bind(global.conn);
  conn.credsUpdate = saveCreds.bind(global.conn);
  conn.ev.on("call", async _0x1ea6bc => {
    for (const _0x1232b4 of _0x1ea6bc) {
      const {
        id: _0x59b7b0,
        from: _0x28bc6e,
        status: _0x3e275c
      } = _0x1232b4;
      const _0x15478b = global.db.data.settings[conn.user.jid];
      if (_0x3e275c === "offer" && _0x15478b.anticall) {
        await conn.rejectCall(_0x59b7b0, _0x28bc6e);
        console.log("Rejecting call from", _0x28bc6e);
      }
    }
  });
  conn.ev.on("messages.upsert", conn.handler);
  conn.ev.on("group-participants.update", conn.participantsUpdate);
  conn.ev.on("groups.update", conn.groupsUpdate);
  conn.ev.on("message.delete", conn.onDelete);
  conn.ev.on("connection.update", conn.connectionUpdate);
  conn.ev.on("creds.update", conn.credsUpdate);
  isInit = false;
  return true;
};
const pluginFolder = global.__dirname(join(__dirname, "./plugins/index"));
const pluginFilter = _0x171bb6 => /\.js$/.test(_0x171bb6);
global.plugins = {};
function _0x3163(_0x147936, _0x4cdc86) {
  _0x147936 = _0x147936 - 152;
  const _0x2c8731 = _0x5252();
  let _0x4597eb = _0x2c8731[_0x147936];
  return _0x4597eb;
}
const _0xc1fccc = _0x3163;
(function (_0x1af3f4, _0xe25af9) {
  const _0x160f7c = _0x3163;
  const _0x49b001 = _0x1af3f4();
  while (true) {
    try {
      const _0x50e5bc = -parseInt(_0x160f7c(161)) / 1 + -parseInt(_0x160f7c(170)) / 2 * (parseInt(_0x160f7c(228)) / 3) + -parseInt(_0x160f7c(179)) / 4 + parseInt(_0x160f7c(171)) / 5 + -parseInt(_0x160f7c(229)) / 6 + parseInt(_0x160f7c(209)) / 7 * (parseInt(_0x160f7c(216)) / 8) + parseInt(_0x160f7c(160)) / 9;
      if (_0x50e5bc === _0xe25af9) {
        break;
      } else {
        _0x49b001.push(_0x49b001.shift());
      }
    } catch (_0x13228c) {
      _0x49b001.push(_0x49b001.shift());
    }
  }
})(_0x5252, 805442);
function toTime(_0x3b74e8) {
  const _0x5e5b1e = _0x3163;
  const _0x481bcc = {
    kueFX: function (_0x426063, _0x3c8439) {
      return _0x426063 / _0x3c8439;
    },
    JXwHl: function (_0xf00ae6, _0x1ebcb7) {
      return _0xf00ae6 - _0x1ebcb7;
    },
    MXJPj: function (_0x1e6763, _0x59d907) {
      return _0x1e6763 / _0x59d907;
    },
    IMXHo: function (_0x42b9f8, _0x512709) {
      return _0x42b9f8 / _0x512709;
    },
    ryWjw: function (_0x4a1cfb, _0x3042fc) {
      return _0x4a1cfb / _0x3042fc;
    },
    XVciz: function (_0x51bcfa, _0xf65734) {
      return _0x51bcfa < _0xf65734;
    },
    rwQoK: function (_0x464a09, _0x403e98) {
      return _0x464a09 < _0x403e98;
    },
    FFbRv: function (_0x191f8d, _0x5e9e9a) {
      return _0x191f8d < _0x5e9e9a;
    }
  };
  const _0x1cc67c = new Date(_0x3b74e8)[_0x5e5b1e(175)]();
  const _0x520194 = Date[_0x5e5b1e(173)]();
  const _0x295678 = Math[_0x5e5b1e(186)](_0x481bcc[_0x5e5b1e(211)](_0x481bcc[_0x5e5b1e(231)](_0x520194, _0x1cc67c), 1000));
  const _0x260a33 = Math[_0x5e5b1e(186)](_0x481bcc[_0x5e5b1e(214)](_0x295678, 60));
  const _0x3bedb0 = Math[_0x5e5b1e(186)](_0x481bcc[_0x5e5b1e(211)](_0x295678, 3600));
  const _0x15e634 = Math[_0x5e5b1e(186)](_0x481bcc[_0x5e5b1e(214)](_0x295678, 86400));
  const _0x865f39 = Math[_0x5e5b1e(186)](_0x481bcc[_0x5e5b1e(189)](_0x295678, 2592000));
  const _0x37b7c8 = Math[_0x5e5b1e(186)](_0x481bcc[_0x5e5b1e(167)](_0x295678, 31536000));
  if (_0x481bcc[_0x5e5b1e(210)](_0x295678, 60)) {
    return _0x295678 + (_0x5e5b1e(226) + _0x5e5b1e(213));
  }
  if (_0x481bcc[_0x5e5b1e(210)](_0x260a33, 60)) {
    return _0x260a33 + (_0x5e5b1e(230) + _0x5e5b1e(213));
  }
  if (_0x481bcc[_0x5e5b1e(210)](_0x3bedb0, 24)) {
    return _0x3bedb0 + (_0x5e5b1e(204) + _0x5e5b1e(154));
  }
  if (_0x481bcc[_0x5e5b1e(198)](_0x15e634, 30)) {
    return _0x15e634 + (_0x5e5b1e(207) + _0x5e5b1e(224));
  }
  if (_0x481bcc[_0x5e5b1e(174)](_0x865f39, 12)) {
    return _0x865f39 + (_0x5e5b1e(185) + _0x5e5b1e(213));
  }
  return _0x37b7c8 + (_0x5e5b1e(166) + _0x5e5b1e(213));
}
async function script(_0x3616e4) {
  const _0x539fa7 = _0x3163;
  const _0xa042cb = {
    gHbyk: function (_0x4dd54b, _0x13fe9a) {
      return _0x4dd54b(_0x13fe9a);
    },
    zsfMd: _0x539fa7(220) + _0x539fa7(182) + _0x539fa7(165) + _0x539fa7(203) + _0x539fa7(221),
    QlAgM: _0x539fa7(225) + _0x539fa7(215) + _0x539fa7(181) + _0x539fa7(191),
    GNNrl: function (_0x83dbe0, _0x9cef0a) {
      return _0x83dbe0(_0x9cef0a);
    },
    bxwHI: _0x539fa7(205) + _0x539fa7(168)
  };
  try {
    const _0x1a0630 = await _0xa042cb[_0x539fa7(190)](fetch, _0xa042cb[_0x539fa7(169)]);
    if (!_0x1a0630.ok) {
      return _0x3616e4[_0x539fa7(219)](_0xa042cb[_0x539fa7(218)]);
    }
    const _0x5625bb = await _0x1a0630[_0x539fa7(232)]();
    _0x3616e4[_0x539fa7(219)](_0x539fa7(158) + _0x539fa7(197) + _0x539fa7(180) + _0x5625bb[_0x539fa7(206)] + (_0x539fa7(183) + _0x539fa7(156)) + (_0x5625bb[_0x539fa7(187)][_0x539fa7(194)] ?? "-") + (_0x539fa7(233) + " ") + (_0x5625bb[_0x539fa7(177) + _0x539fa7(188)] ?? 0) + (_0x539fa7(155) + "* ") + (_0x5625bb[_0x539fa7(163)] ?? 0) + (_0x539fa7(200) + _0x539fa7(164)) + _0xa042cb[_0x539fa7(190)](toTime, _0x5625bb[_0x539fa7(208)]) + (_0x539fa7(193) + _0x539fa7(201) + "* ") + _0xa042cb[_0x539fa7(190)](toTime, _0x5625bb[_0x539fa7(153)]) + (_0x539fa7(223) + _0x539fa7(212) + _0x539fa7(217)) + _0xa042cb[_0x539fa7(184)](toTime, _0x5625bb[_0x539fa7(159)]) + (_0x539fa7(196) + " ") + _0x5625bb[_0x539fa7(202)] + "\n");
  } catch (_0x139c3a) {
    console[_0x539fa7(178)](_0x139c3a);
    return _0x3616e4[_0x539fa7(219)](_0xa042cb[_0x539fa7(195)]);
  }
}
script[_0xc1fccc(176)] = [_0xc1fccc(157)];
script[_0xc1fccc(172)] = [_0xc1fccc(162)];
script[_0xc1fccc(192)] = ["sc", _0xc1fccc(157), _0xc1fccc(199)];
global[_0xc1fccc(152)][_0xc1fccc(222) + _0xc1fccc(227)] = script;
function _0x5252() {
  const _0x411fc8 = ["html_url", "oureddineo", " hours ag", "Try again ", "name", " days ag", "created_at", "112JKHAtA", "XVciz", "kueFX", " published", "go", "MXJPj", "fetch repo", "255928xagcCR", ":* ", "QlAgM", "reply", "https://ap", "uafy/silana-v2", "__Sc__By__", "\n🚀 *Last", "o", "Failed to ", " seconds a", "AgusXzz__", "185349XdquOm", "146364mHUXLm", " minutes a", "JXwHl", "json", "\n⭐ *Star:*", "plugins", "updated_at", "o", "\n🍴 *Forks:", ":* ", "script", "*Script", "pushed_at", "14237325JOhDJJ", "1230800AYOktl", "info", "forks", ":* ", "om/repos/n", " years a", "ryWjw", "later.", "zsfMd", "2PwIRxW", "2780220hARUmo", "tags", "now", "FFbRv", "getTime", "help", "stargazers", "error", "2109624yDrmdC", "✨ *Name:* ", "sitory inf", "i.github.c", "\n👤 *Owner", "GNNrl", " months a", "floor", "owner", "_count", "IMXHo", "gHbyk", "o", "command", "\n♻️ *Last", "login", "bxwHI", "\n🔗 *Link:*", " Information*\n\n", "rwQoK", "esce", "\n📅 *Created", " update:"];
  _0x5252 = function () {
    return _0x411fc8;
  };
  return _0x5252();
}
async function filesInit() {
  for (let _0x597079 of _0x286f44.readdirSync(pluginFolder).filter(pluginFilter)) {
    try {
      let _0x1a2961 = global.__filename(join(pluginFolder, _0x597079));
      const _0x519fa6 = await import(_0x1a2961);
      global.plugins[_0x597079] = _0x519fa6.default || _0x519fa6;
    } catch (_0x455050) {
      conn.logger.error("❌ Failed to load plugins " + _0x597079 + ": " + _0x455050);
      delete global.plugins[_0x597079];
    }
  }
}
filesInit().then(_0x19829b => console.log("Successfully Loaded " + Object.keys(global.plugins).length + " Plugins")).catch(console.error);
global.reload = async (_0x398a6b, _0x14a62e) => {
  if (pluginFilter(_0x14a62e)) {
    let _0x4bf670 = global.__filename(join(pluginFolder, _0x14a62e), true);
    if (_0x14a62e in global.plugins) {
      if (_0x286f44.existsSync(_0x4bf670)) {
        conn.logger.info("re - require plugin '" + _0x14a62e + "'");
      } else {
        conn.logger.warn("deleted plugin '" + _0x14a62e + "'");
        return delete global.plugins[_0x14a62e];
      }
    } else {
      conn.logger.info("requiring new plugin '" + _0x14a62e + "'");
    }
    let _0x45ed72 = _0x1caaef(_0x286f44.readFileSync(_0x4bf670), _0x14a62e, {
      sourceType: "module",
      allowAwaitOutsideFunction: true
    });
    if (_0x45ed72) {
      conn.logger.error("syntax error while loading '" + _0x14a62e + "'\n" + format(_0x45ed72));
    } else {
      try {
        const _0xd21df = await import(global.__filename(_0x4bf670) + "?update=" + Date.now());
        global.plugins[_0x14a62e] = _0xd21df.default || _0xd21df;
      } catch (_0x9b1c18) {
        conn.logger.error("error require plugin '" + _0x14a62e + "\n" + format(_0x9b1c18) + "'");
      } finally {
        global.plugins = Object.fromEntries(Object.entries(global.plugins).sort(([_0x37f657], [_0x515eec]) => _0x37f657.localeCompare(_0x515eec)));
      }
    }
  }
};
Object.freeze(global.reload);
_0x286f44.watch(pluginFolder, global.reload);
await global.reloadHandler();
async function _quickTest() {
  let _0x50ee01 = await Promise.all([spawn("ffmpeg"), spawn("ffprobe"), spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-filter_complex", "color", "-frames:v", "1", "-f", "webp", "-"]), spawn("convert"), spawn("magick"), spawn("gm"), spawn("find", ["--version"])].map(_0x43df35 => {
    return Promise.race([new Promise(_0x1cfa2a => {
      _0x43df35.on("close", _0x215abc => {
        _0x1cfa2a(_0x215abc !== 127);
      });
    }), new Promise(_0x5b7b37 => {
      _0x43df35.on("error", _0x2fdd1e => _0x5b7b37(false));
    })]);
  }));
  let [_0x5eba40, _0x2c81a6, _0x212511, _0x2f494a, _0x51a29c, _0x277e17, _0x5887ab] = _0x50ee01;
  let _0x6fbe74 = global.support = {
    ffmpeg: _0x5eba40,
    ffprobe: _0x2c81a6,
    ffmpegWebp: _0x212511,
    convert: _0x2f494a,
    magick: _0x51a29c,
    gm: _0x277e17,
    find: _0x5887ab
  };
  Object.freeze(global.support);
  if (!_0x6fbe74.ffmpeg) {
    conn.logger.warn("Please install ffmpeg for sending videos (apt install ffmpeg)");
  }
  if (_0x6fbe74.ffmpeg && !_0x6fbe74.ffmpegWebp) {
    conn.logger.warn("Stickers may not animated without libwebp on ffmpeg (--enable-ibwebp while compiling ffmpeg)");
  }
  if (!_0x6fbe74.convert && !_0x6fbe74.magick && !_0x6fbe74.gm) {
    conn.logger.warn("Stickers may not work without imagemagick if libwebp on ffmpeg doesnt isntalled (apt install imagemagick)");
  }
}
_quickTest().then(() => conn.logger.info("☑️ Quick Test Done")).catch(console.error);
function closeDB() {
  try {
    global.db.sqlite.close();
    console.log("Database closed");
  } catch (_0x245551) {
    console.error(_0x245551);
  }
}
process.on("uncaughtException", console.error);
process.on("exit", closeDB);
process.on("SIGINT", closeDB);
process.on("SIGTERM", closeDB);
