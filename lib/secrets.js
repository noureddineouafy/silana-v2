// lib/secrets.js — embedded API keys/tokens live ONLY in app/secrets.json
// (chmod 600, per bot, never committed / bundled / synced / backed up).
// Plugins call secret('name') / secretArray('name') instead of carrying
// literals. There is NO literal fallback: a missing entry logs an explicit
// error (name only, never a value) and returns '' / [], so the feature
// fails loudly instead of silently using a baked-in key.
// Added 2026-12-08 (infra item 10: secrets out of plugins).
// This file is a template loader with NO secret values: create your own
// app/secrets.json (chmod 600, never commit it) holding your keys.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const SECRETS_PATH = path.join(APP_DIR, 'secrets.json')

let cache = null
let cacheMtimeMs = 0
const warned = new Set()

function load() {
  let st
  try {
    st = fs.statSync(SECRETS_PATH)
  } catch (e) {
    if (!warned.has('__file__')) {
      warned.add('__file__')
      console.error('[secrets] ❌ secrets.json not found at ' + SECRETS_PATH +
        ' — features needing API keys will fail until it is restored (chmod 600).')
    }
    cache = {}
    cacheMtimeMs = 0
    return cache
  }
  if (cache && st.mtimeMs === cacheMtimeMs) return cache
  try {
    const parsed = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8'))
    cache = (parsed && typeof parsed === 'object') ? parsed : {}
    cacheMtimeMs = st.mtimeMs
    if ((st.mode & 0o077) !== 0 && !warned.has('__perms__')) {
      warned.add('__perms__')
      console.error('[secrets] ⚠️ secrets.json permissions are loose (mode ' +
        (st.mode & 0o777).toString(8) + '), expected 600.')
    }
  } catch (e) {
    console.error('[secrets] ❌ secrets.json unreadable/invalid JSON: ' + ((e && e.message) || e))
    cache = {}
    cacheMtimeMs = st.mtimeMs
  }
  return cache
}

function warnMissing(name) {
  if (warned.has(name)) return
  warned.add(name)
  console.error('[secrets] ❌ missing secret "' + name + '" in secrets.json — ' +
    'the feature using it will fail. Add it to ' + SECRETS_PATH + ' (chmod 600).')
}

// Single string secret, '' when missing (explicit log above, no fallback).
export function secret(name) {
  const v = load()[name]
  if (typeof v === 'string' && v.length) return v
  warnMissing(name)
  return ''
}

// Array-of-strings secret (e.g. a key pool), [] when missing.
export function secretArray(name) {
  const v = load()[name]
  if (Array.isArray(v)) {
    const out = v.filter(k => typeof k === 'string' && k.length > 10)
    if (out.length) return out
  }
  warnMissing(name)
  return []
}

export function hasSecret(name) {
  const v = load()[name]
  return (typeof v === 'string' && v.length > 0) ||
    (Array.isArray(v) && v.some(k => typeof k === 'string' && k.length > 10))
}

// Fresh read bypassing the cache (backup encryption key). Throws an
// explicit, value-free error when the entry is absent.
export function secretFresh(name) {
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8'))
  } catch (e) {
    throw new Error('secrets.json unreadable: ' + ((e && e.message) || e))
  }
  const v = parsed && parsed[name]
  if (typeof v !== 'string' || !v.length) {
    throw new Error('missing secret "' + name + '" in secrets.json')
  }
  return v
}

export default { secret, secretArray, hasSecret, secretFresh, SECRETS_PATH }
