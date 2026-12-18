/**
 * @param {import('baileys').WASocket | import('baileys').WALegacySocket}
 */
function bind(conn) {
	if (!conn.chats) conn.chats = {};
	/**
	 *
	 * @param {import('baileys').Contact[]|{contacts:import('baileys').Contact[]}} contacts
	 * @returns
	 */
	function updateNameToDb(contacts) {
		if (!contacts) return;
		try {
			contacts = contacts.contacts || contacts;
			for (const contact of contacts) {
				const id = conn.decodeJid(contact.id);
				if (!id || id === 'status@broadcast') continue;
				let chats = conn.chats[id];
				if (!chats) chats = conn.chats[id] = { ...contact, id };
				conn.chats[id] = {
					...chats,
					...{
						...contact,
						id,
						...(id.endsWith('@g.us') ? { subject: contact.subject || contact.name || chats.subject || '' } : { name: contact.notify || contact.name || chats.name || chats.notify || '' }),
					},
				};
			}
		} catch (e) {
			console.error(e);
		}
	}
	conn.ev.on('contacts.upsert', updateNameToDb);
	conn.ev.on('groups.update', updateNameToDb);
	conn.ev.on('contacts.set', updateNameToDb);
	conn.ev.on('chats.set', async ({ chats }) => {
		try {
			for (let { id, name, readOnly } of chats) {
				id = conn.decodeJid(id);
				if (!id || id === 'status@broadcast') continue;
				const isGroup = id.endsWith('@g.us');
				let chats = conn.chats[id];
				if (!chats) chats = conn.chats[id] = { id };
				chats.isChats = !readOnly;
				if (name) chats[isGroup ? 'subject' : 'name'] = name;
				if (isGroup) {
					if (name) chats.subject = name;
					// Reuse cached metadata when it already has a participant
					// list — refetching full metadata on every chats.set is
					// very slow for large groups over the tunnel.
					if (!Array.isArray(chats.metadata?.participants)) {
						const metadata = await conn.groupMetadata(id).catch(() => null);
						if (metadata) {
							if (metadata.subject) chats.subject = metadata.subject;
							chats.metadata = metadata;
						}
					}
				}
			}
		} catch (e) {
			console.error(e);
		}
	});

	conn.ev.on('group-participants.update', async ({ id, participants, action }) => {
		try {
			if (!id) return;
			id = conn.decodeJid(id);
			if (id === 'status@broadcast') return;
			if (!(id in conn.chats)) conn.chats[id] = { id };
			let chat = conn.chats[id];
			chat.isChats = true;

			const pidOf = (p) => (typeof p === 'string' ? p : p?.id || p?.jid || p?.phoneNumber || p?.lid || '');
			// LID era: same person may appear as @lid in one place and
			// @s.whatsapp.net in another — compare every identity field.
			const idsOf = (p) => (typeof p === 'string' ? [p] : [p?.id, p?.lid, p?.phoneNumber, p?.jid]).map((v) => { try { return v ? conn.decodeJid(v) : null; } catch { return v || null; } }).filter(Boolean);
			const samePerson = (a, b) => { const bs = new Set(idsOf(b)); return idsOf(a).some((id) => bs.has(id)); };
			const list = Array.isArray(participants) ? participants : [];

			let metadata = chat.metadata;
			// Partial metadata (e.g. from a groups.update with only a subject)
			// has no participants array — that caused:
			// TypeError: Cannot read properties of undefined (reading 'find')
			// Treat missing/invalid participants as missing metadata and refetch.
			if (!metadata || !Array.isArray(metadata.participants)) {
				try {
					const fresh = await conn.groupMetadata(id);
					if (fresh && Array.isArray(fresh.participants)) {
						metadata = fresh;
						chat.metadata = metadata;
						chat.subject = metadata.subject;
					}
				} catch (e) {
					// ignore — handled by the guard below
				}
			}
			if (!metadata || !Array.isArray(metadata.participants)) {
				// Still no usable participant list: initialise an empty one on
				// whatever metadata we have (or a stub) instead of crashing.
				metadata = { ...(metadata || {}), id, participants: [] };
				chat.metadata = metadata;
				if (action !== 'add' && action !== 'revoked_membership_requests') return;
			}

			switch (action) {
				case 'add':
				case 'revoked_membership_requests':
					for (const p of list) {
						const pid = pidOf(p);
						if (!pid) continue;
						if (!metadata.participants.find((x) => samePerson(x, p))) {
							metadata.participants.push(typeof p === 'string' ? { id: p } : p);
						}
					}
					break;

				case 'promote':
				case 'demote':
					for (const p of list) {
						const pid = pidOf(p);
						const target = metadata.participants.find((x) => samePerson(x, p));
						if (target) target.admin = action === 'promote' ? 'admin' : null;
					}
					break;

				case 'remove':
					metadata.participants = metadata.participants.filter((a) => !list.find((b) => samePerson(b, a)));
					break;
			}
		} catch (e) {
			console.error('[store] group-participants.update failed:', e);
		}
	});

	conn.ev.on('groups.update', (updates) => {
		for (const update of updates) {
			const id = conn.decodeJid(update.id);
			if (!id || id === 'status@broadcast') continue;
			const isGroup = id.endsWith('@g.us');
			if (!isGroup) continue;
			let chat = conn.chats[id];
			if (!chat) chat = conn.chats[id] = { id };
			chat.isChats = true;
			const prevParticipants = chat.metadata?.participants;
			chat.metadata = {
				...(chat.metadata || {}),
				...update,
			};
			// A partial groups.update must not wipe the participant list
			if (!Array.isArray(chat.metadata.participants) && Array.isArray(prevParticipants)) {
				chat.metadata.participants = prevParticipants;
			}
			if (update.subject) chat.subject = update.subject;
		}
	});

	conn.ev.on('chats.upsert', (chatsUpsert) => {
		try {
			const { id } = chatsUpsert;
			if (!id || id === 'status@broadcast') return;
			conn.chats[id] = { ...(conn.chats[id] || {}), ...chatsUpsert, isChats: true };
			const isGroup = id.endsWith('@g.us');
			if (isGroup) conn.insertAllGroup().catch(() => null);
		} catch (e) {
			console.error(e);
		}
	});

	conn.ev.on('presence.update', async ({ id, presences }) => {
		try {
			const sender = Object.keys(presences)[0] || id;
			const _sender = conn.decodeJid(sender);
			const presence = presences[sender]['lastKnownPresence'] || 'composing';
			let chats = conn.chats[_sender];
			if (!chats) chats = conn.chats[_sender] = { id: sender };
			chats.presences = presence;
			if (id.endsWith('@g.us')) {
				let chats = conn.chats[id];
				if (!chats) chats = conn.chats[id] = { id };
			}
		} catch (e) {
			console.error(e);
		}
	});
}

export default {
	bind,
};
