// lib/newsletter-meta.js — MEX newsletter metadata with binary-frame fallback.
// Extracted from plugins/channel-id.js (audit 2026-12-12) so channel
// plugins share the proven workaround instead of raw newsletterMetadata,
// which dies in JSON.parse under the bot Android identity.

const METADATA_QUERY_ID = '6563316087068696' // QueryIds.METADATA

function extractJsonObject(text) {
	const start = text.indexOf('{')
	if (start < 0) return null
	let depth = 0, inStr = false, esc = false
	for (let i = start; i < text.length; i++) {
		const c = text[i]
		if (inStr) {
			if (esc) esc = false
			else if (c === '\\') esc = true
			else if (c === '"') inStr = false
		} else if (c === '"') inStr = true
		else if (c === '{') depth++
		else if (c === '}') { depth--; if (depth === 0) { try { return JSON.parse(text.slice(start, i + 1)) } catch { return null } } }
	}
	return null
}

async function newsletterMetadataManual(conn, type, key) {
	const variables = {
		fetch_creation_time: true,
		fetch_full_image: true,
		fetch_viewer_metadata: true,
		input: { key, type: String(type).toUpperCase() },
	}
	const res = await conn.query({
		tag: 'iq',
		attrs: { id: conn.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
		content: [{
			tag: 'query',
			attrs: { query_id: METADATA_QUERY_ID },
			content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
		}],
	})
	const resultNode = (res?.content || []).find((n) => n && n.tag === 'result')
	if (!resultNode?.content) throw new Error('MEX metadata: empty result')
	const rawBuf = Buffer.from(resultNode.content)
	const text = rawBuf.toString('utf-8')

	const data = extractJsonObject(text)
	if (data) {
		if (data?.errors?.length) throw new Error(data.errors[0]?.message || 'GraphQL error')
		const r = data?.data?.xwa2_newsletter_metadata
		const meta = r?.result && typeof r.result === 'object' && 'id' in r.result ? r.result : r
		if (meta && typeof meta === 'object' && 'id' in meta) return meta
	}

	// Binary frame: the channel JID is echoed as a length-prefixed
	// string. Log a hex sample so the frame can be decoded further if
	// full details are ever needed; the ID is what matters most.
	const jidMatch = text.match(/\d{10,25}@newsletter/)
	if (jidMatch) {
		console.log('[channel-id] binary MEX metadata frame (' + rawBuf.length + 'B), hex head:', rawBuf.subarray(0, 256).toString('hex'))
		return { id: jidMatch[0], _binary: true }
	}
	throw new Error('MEX metadata: no JSON and no JID in result (first bytes: ' + rawBuf.subarray(0, 32).toString('hex') + ')')
}

export async function getMetadata(conn, type, key) {
	try {
		return await conn.newsletterMetadata(type, key)
	} catch (e) {
		if (!/not valid JSON/i.test((e && e.message) || '')) throw e
		return await newsletterMetadataManual(conn, type, key)
	}
}

