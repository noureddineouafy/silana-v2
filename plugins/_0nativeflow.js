// plugins/_0nativeflow.js — Native Flow biz-node name fix.
//
// Fix taken from Elaina-Baileys commit 0ebe1be (2026-12-18, user
// order: buttons fix only, no library swap). Several plugins relay
// interactive messages manually with a hardcoded
// <native_flow name="mixed"> biz node; receivers ignore buttons
// whose flow name does not match. This layer wraps conn.relayMessage
// and rewrites that name from the message's actual buttons via
// lib/nativeflow-name.js (first-button map, review_and_pay ->
// order_details, mixed only for carousel / unknown flow / grouping
// violation, prototype-name guard). Official Baileys sendMessage
// already derives the name itself and bypasses conn.relayMessage
// internally, so it is untouched. No node_modules edit: an npm
// install cannot lose this.
//
// Installed once per conn (__nativeflowV1 flag), immediately on
// hot-reload when global.conn is live, via handler.all on cold boot,
// and by a 20 s poll for a recreated socket (same pattern as
// _alerts). Restart the bot after replacing this file: hot unload
// does not remove the wrapper.
import { fixNativeFlowBizNodes } from '../lib/nativeflow-name.js'

function install(conn) {
  if (!conn || conn.__nativeflowV1 || typeof conn.relayMessage !== 'function') return false
  const original = conn.relayMessage.bind(conn)
  const patched = async (jid, message, options) => {
    try {
      if (options && Array.isArray(options.additionalNodes)) {
        const { nodes, from, to } = fixNativeFlowBizNodes(options.additionalNodes, message)
        if (nodes !== options.additionalNodes) {
          console.log(`[nativeflow] biz name ${from || '(none)'} -> ${to}`)
          options = { ...options, additionalNodes: nodes }
        }
      }
    } catch { /* name fix must never block a send */ }
    return original(jid, message, options)
  }
  let ok = false
  try { conn.relayMessage = patched; ok = conn.relayMessage === patched } catch {}
  if (!ok) {
    try {
      Object.defineProperty(conn, 'relayMessage', { value: patched, writable: true, configurable: true, enumerable: true })
      ok = conn.relayMessage === patched
    } catch {}
  }
  if (ok) {
    conn.__nativeflowV1 = true
    console.log('[nativeflow] biz-name layer installed')
  }
  return ok
}

try { install(globalThis.conn) } catch {}
try {
  if (globalThis.__nativeflowTimer) clearInterval(globalThis.__nativeflowTimer)
  globalThis.__nativeflowTimer = setInterval(() => { try { install(globalThis.conn) } catch {} }, 20000)
  if (globalThis.__nativeflowTimer.unref) globalThis.__nativeflowTimer.unref()
} catch {}

let handler = async () => {}
handler.all = async function () {
  try { install(globalThis.conn) } catch {}
}
handler.__test = { install }
export default handler
