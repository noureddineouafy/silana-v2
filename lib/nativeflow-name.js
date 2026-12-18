// lib/nativeflow-name.js — Native Flow biz-node name resolver.
//
// Fix taken from Elaina-Baileys commit 0ebe1be (2026-12-18, user order:
// "take the buttons fix only"), applied in Silana's own layer — the
// Baileys library itself is NOT modified, so an npm install cannot
// lose this.
//
// Problem: Silana's manual relayMessage paths (lib/simple.js
// sendButton, lib/MessageBuilder.js Button, and several plugins)
// hardcoded the <biz><interactive><native_flow name="mixed"> node for
// every button set. Receivers ignore native-flow buttons whose flow
// name does not match the buttons, so e.g. a lone cta_copy button
// sent as "mixed" may not render. Official Baileys 7.2.3 already
// derives the right name on its sendMessage path
// (lib/Utils/interactive-messages.js getNativeFlowName); this helper
// brings the same logic to our manual paths, plus the grouping rule:
// a set that breaks WhatsApp grouping (quick_reply mixed with CTA,
// >10 quick replies, >3 CTA) stays "mixed", as do carousels and
// unknown flows.
//
// Name map = WA Web's getNativeFlowNameByButtonName, as in Baileys
// 7.2.3. Note single_select / send_location are NOT in WA Web's map,
// so they resolve to "mixed", which receivers accept for any button.

const BUTTON_NAME_TO_NATIVE_FLOW = {
  offer_payment_account: 'offer_payment_account',
  review_and_pay: 'order_details',
  payment_info: 'payment_info',
  br_payment_state: 'br_payment_state',
  review_order: 'order_status',
  order_status: 'order_status',
  payment_status: 'payment_status',
  payment_method: 'payment_method',
  open_webview: 'message_with_link',
  message_with_link_status: 'message_with_link_status',
  cta_url: 'cta_url',
  cta_call: 'cta_call',
  quick_reply: 'quick_reply',
  catalog_message: 'catalog_message',
  cta_catalog: 'cta_catalog',
  cta_copy: 'cta_copy',
  galaxy_message: 'galaxy_message',
  payment_reminder: 'payment_reminder',
  booking_confirmation: 'booking_confirmation',
  booking_status: 'booking_confirmation',
  call_permission_request: 'call_permission_request',
  payment_request: 'payment_request',
  api_signup: 'api_signup',
  inapp_signup: 'inapp_signup',
  cta_app: 'cta_app',
  form_message: 'form_message',
}

export const MIXED_NATIVE_FLOW = 'mixed'
const MAX_QUICK_REPLY_BUTTONS = 10
const MAX_CTA_BUTTONS = 3

// Own keys only, so a button named like an Object.prototype member
// (`constructor`, `toString`, ...) maps to `mixed`, never to a
// prototype value.
function nativeFlowByButtonName(name) {
  return name && Object.prototype.hasOwnProperty.call(BUTTON_NAME_TO_NATIVE_FLOW, name)
    ? BUTTON_NAME_TO_NATIVE_FLOW[name]
    : MIXED_NATIVE_FLOW
}

// True when the set breaks WhatsApp grouping: quick replies only
// (<=10) or CTA buttons only (<=3).
export function buttonsViolateGrouping(buttons) {
  if (!Array.isArray(buttons) || !buttons.length) return false
  const firstIsQuickReply = buttons[0]?.name === 'quick_reply'
  const max = firstIsQuickReply ? MAX_QUICK_REPLY_BUTTONS : MAX_CTA_BUTTONS
  if (buttons.length > max) return true
  return buttons.some((b) => (b?.name === 'quick_reply') !== firstIsQuickReply)
}

// Flow name for a native-flow button list: the mapped name of the
// first button, or `mixed` for an empty/unknown/grouping-violating set.
export function resolveNativeFlowName(buttons) {
  if (!Array.isArray(buttons) || !buttons.length) return MIXED_NATIVE_FLOW
  if (buttonsViolateGrouping(buttons)) return MIXED_NATIVE_FLOW
  return nativeFlowByButtonName(buttons[0]?.name)
}

function unwrap(content) {
  for (let i = 0; i < 5 && content; i++) {
    const inner = content.ephemeralMessage ||
      content.viewOnceMessage ||
      content.viewOnceMessageV2 ||
      content.viewOnceMessageV2Extension ||
      content.documentWithCaptionMessage ||
      content.deviceSentMessage
    if (!inner?.message) break
    content = inner.message
  }
  return content
}

// Flow name for a full message content object, or undefined when the
// message carries no native-flow buttons (leave its nodes alone).
// Carousel and button-less interactive messages resolve to `mixed`.
export function nativeFlowNameForMessage(message) {
  const content = unwrap(message)
  const interactive = content?.interactiveMessage
  if (!interactive) return undefined
  if (interactive.carouselMessage) return MIXED_NATIVE_FLOW
  const buttons = interactive.nativeFlowMessage?.buttons
  if (buttons?.length) return resolveNativeFlowName(buttons)
  if (!interactive.shopStorefrontMessage) return MIXED_NATIVE_FLOW
  return undefined
}

// The <biz> node our manual paths attach, with the resolved name.
export function nativeFlowBizNode(name) {
  return {
    tag: 'biz',
    attrs: {},
    content: [{
      tag: 'interactive',
      attrs: { type: 'native_flow', v: '1' },
      content: [{ tag: 'native_flow', attrs: { v: '9', name: name || MIXED_NATIVE_FLOW } }],
    }],
  }
}

// Correct the native_flow name inside an additionalNodes array for
// this message. Returns { nodes, from, to } — nodes is a corrected
// copy when a change was needed, otherwise the original array.
// Never throws: on any surprise the original nodes pass through.
export function fixNativeFlowBizNodes(additionalNodes, message) {
  try {
    if (!Array.isArray(additionalNodes) || !additionalNodes.length) {
      return { nodes: additionalNodes, from: undefined, to: undefined }
    }
    const wanted = nativeFlowNameForMessage(message)
    if (!wanted) return { nodes: additionalNodes, from: undefined, to: undefined }
    let from
    let changed = false
    const nodes = additionalNodes.map((node) => {
      if (node?.tag !== 'biz' || !Array.isArray(node.content)) return node
      let nodeChanged = false
      const content = node.content.map((child) => {
        if (child?.tag !== 'interactive' || child.attrs?.type !== 'native_flow' ||
            !Array.isArray(child.content)) return child
        let childChanged = false
        const inner = child.content.map((flow) => {
          if (flow?.tag !== 'native_flow') return flow
          if (flow.attrs?.name === wanted) return flow
          from = flow.attrs?.name
          childChanged = true
          return { ...flow, attrs: { ...flow.attrs, name: wanted } }
        })
        if (!childChanged) return child
        nodeChanged = true
        return { ...child, content: inner }
      })
      if (!nodeChanged) return node
      changed = true
      return { ...node, content }
    })
    return changed
      ? { nodes, from, to: wanted }
      : { nodes: additionalNodes, from: undefined, to: wanted }
  } catch {
    return { nodes: additionalNodes, from: undefined, to: undefined }
  }
}
