import { generateWAMessageFromContent } from 'baileys';
import { randomBytes } from 'node:crypto';

async function sendViewOnceText(conn, jid, body, variant) {
	const wrapper = variant === 'ext' ? 'viewOnceMessageV2Extension' : 'viewOnceMessageV2';
	const waMsg = await generateWAMessageFromContent(
		jid,
		{
			messageContextInfo: { messageSecret: randomBytes(32) },
			[wrapper]: {
				message: {
					extendedTextMessage: { text: body, viewOnce: true },
				},
			},
		},
		{ userJid: conn.user?.id }
	);
	await conn.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
	return waMsg;
}

let handler = async (m, { conn, text, command }) => {
	let body = String(text || '').trim();

	// Reply mode: take the quoted message's text when no text was given.
	if (!body && m.quoted) {
		body = String(m.quoted.text || m.quoted.caption || '').trim();
	}

	if (!body) {
		return m.reply(
			'👁️ *نص بعرض واحد (View Once)*\n' +
			'• `.vtext <النص>` — صيفط النص كـ view-once\n' +
			'• `.vtextext <النص>` — نفس الشي بالنسخة V2Extension\n' +
			'• ولا رد على أي رسالة نصية بـ `.vtext` — كتعاود تصيفطها view-once'
		);
	}

	if (body.length > 4000) {
		return m.reply(`✂️ النص طويل بزاف (${body.length} حرف) — الحد الأقصى 4000 حرف.`);
	}

	// NOTE: 'vtext' itself contains the substring 'ext' — compare exactly.
	const variant = String(command || '').toLowerCase() === 'vtextext' ? 'ext' : 'v2';
	try {
		await sendViewOnceText(conn, m.chat, body, variant);
	} catch (e) {
		console.error('[VTEXT] relay failed:', e);
		return m.reply(`❌ فشل إرسال النص view-once: ${e.message}`);
	}
};

handler.help = ['textviewonce'];
handler.tags = ['tools'];
handler.command = /^(textviewonce|vtext)$/i;
handler.register = false;
export default handler;
