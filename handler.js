import { smsg } from './lib/simple.js';
import { format } from 'util';
import { fileURLToPath } from 'url';
import path from 'path';
import { unwatchFile, watchFile } from 'fs';
import chalk from 'chalk';

/**
 * Handle messages upsert
 * @param {import('baileys').BaileysEventMap<unknown>['messages.upsert']} groupsUpdate
 */
export async function handler(chatUpdate) {
	if (!chatUpdate) return;
	this.pushMessage(chatUpdate.messages).catch(console.error);
	let m = chatUpdate.messages[chatUpdate.messages.length - 1];
	if (!m) return;
	if (global.db.data == null) await global.loadDatabase();
	try {
		m = smsg(this, m) || m;
		if (!m) return;
		m.exp = 0;
		m.limit = false;

		if (m.sender.endsWith('@broadcast') || m.sender.endsWith('@newsletter')) return;
		await (await import(`./lib/database.js?v=${Date.now()}`)).default(m, this);

		if (typeof m.text !== 'string') m.text = '';

				const isROwner = [this.user?.id || this.user?.jid, global.conn?.user?.id, ...(Array.isArray(global.owner) ? global.owner : []).filter((e) => Array.isArray(e) && e[0]).map(([number]) => number)].filter(Boolean).map((v) => { try { return conn.decodeJid(v) || v; } catch { return v; } }).map((v) => String(v).replace(/[^0-9]/g, '')).filter(Boolean).includes(m.sender.replace(/[^0-9]/g, ''));
		const isOwner = isROwner || m.fromMe;
		const isPrems = isROwner || db.data.users[m.sender]?.premiumTime > 0;

		if (global.db.data.settings[this.user?.jid]?.gconly && !m.isGroup && !isOwner && !isPrems) return;
		if (!global.db.data.settings[this.user?.jid]?.public && !isOwner && !m.fromMe) return;

		if (m.isBaileys) return;
		m.exp += Math.ceil(Math.random() * 10);

		let usedPrefix;
		let _user = global.db.data && global.db.data.users && global.db.data.users[m.sender];

		let groupMetadata = (m.isGroup ? (conn.chats[m.chat] || {}).metadata || (await this.groupMetadata(m.chat).catch((_) => null)) : {}) || {};
		let participants = (m.isGroup ? groupMetadata.participants : []) || [];
		// LID era: a participant may be listed under @lid with phoneNumber/jid
		// holding the @s.whatsapp.net form (or vice versa), and cached metadata
		// can miss a promote when the event id form differs from the cached id.
		// Match on ANY identity field; refresh stale metadata (throttled 60s per
		// group) when a command arrives but bot/user admin state looks missing.
		const _idsOf = (p) => [p?.id, p?.lid, p?.phoneNumber, p?.jid].map((v) => { try { return v ? conn.decodeJid(v) : null; } catch { return v || null; } }).filter(Boolean);
		const _findPart = (targets) => {
			const t = new Set(targets.map((v) => { try { return v ? conn.decodeJid(v) : null; } catch { return v || null; } }).filter(Boolean));
			for (const v of [...t]) { try { const g = conn.getJid(v); if (g) t.add(g); } catch {} }
			return participants.find((u) => _idsOf(u).some((id) => t.has(id) || t.has(conn.getJid(id)))) || {};
		};
		const _botIds = () => [this.user?.jid, this.user?.id, this.user?.lid];
		const _userIds = () => [m.sender, m.key?.participant, m.key?.participantAlt, m.participant];
		let user = m.isGroup ? _findPart(_userIds()) : {}; // User Data
		let bot = m.isGroup ? _findPart(_botIds()) : {}; // Your Data
		if (m.isGroup && /^[.!/#]/.test((m.text || '').trim()) && (!bot?.admin || !user?.admin)) {
			global.__metaRefresh = global.__metaRefresh || {};
			const _now = Date.now();
			if (_now - (global.__metaRefresh[m.chat] || 0) > 60000) {
				global.__metaRefresh[m.chat] = _now;
				const _fresh = await this.groupMetadata(m.chat).catch(() => null);
				if (_fresh && Array.isArray(_fresh.participants)) {
					groupMetadata = _fresh;
					participants = _fresh.participants;
					if (conn.chats[m.chat]) conn.chats[m.chat].metadata = _fresh;
					user = _findPart(_userIds());
					bot = _findPart(_botIds());
				}
			}
		}
		const isRAdmin = user?.admin == 'superadmin' || false;
		const isAdmin = isRAdmin || user?.admin == 'admin' || false; // Is User Admin?
		const isBotAdmin = bot?.admin || false; // Are you Admin?

		const ___dirname = path.join(path.dirname(fileURLToPath(import.meta.url)), './plugins');
		for (let name in global.plugins) {
			let plugin = global.plugins[name];
			if (!plugin) continue;
			if (plugin.disabled) continue;
			const __filename = path.join(___dirname, name);
			if (typeof plugin.all === 'function') {
				try {
					await plugin.all.call(this, m, {
						chatUpdate,
						__dirname: ___dirname,
						__filename,
					});
				} catch (e) {
					// if (typeof e === 'string') continue
					console.error(e);
					for (let [jid] of global.owner.filter(([number, _, isDeveloper]) => isDeveloper && number)) {
						let data = (await conn.onWhatsApp(jid))[0] || {};
						if (data.exists) m.reply(`*Plugin:* ${name}\n*Sender:* ${m.sender}\n*Chat:* ${m.chat}\n*Command:* ${m.text}\n\n\`\`\`${format(e)}\`\`\``.trim(), data.jid);
					}
				}
			}
			if (plugin.tags && plugin.tags.includes('admin')) {
				// global.dfail('restrict', m, this)
				continue;
			}
			const str2Regex = (str) => str.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
			let _prefix = plugin.customPrefix ? plugin.customPrefix : conn.prefix ? conn.prefix : global.prefix;
			let match = (
				_prefix instanceof RegExp // RegExp Mode?
					? [[_prefix.exec(m.text), _prefix]]
					: Array.isArray(_prefix) // Array?
						? _prefix.map((p) => {
								let re =
									p instanceof RegExp // RegExp in Array?
										? p
										: new RegExp(str2Regex(p));
								return [re.exec(m.text), re];
							})
						: typeof _prefix === 'string' // String?
							? [[new RegExp(str2Regex(_prefix)).exec(m.text), new RegExp(str2Regex(_prefix))]]
							: [[[], new RegExp()]]
			).find((p) => p[1]);
			if (typeof plugin.before === 'function') {
				if (
					await plugin.before.call(this, m, {
						match,
						conn: this,
						participants,
						groupMetadata,
						user,
						bot,
						isROwner,
						isOwner,
						isRAdmin,
						isAdmin,
						isBotAdmin,
						isPrems,
						chatUpdate,
						__dirname: ___dirname,
						__filename,
					})
				)
					continue;
			}
			if (typeof plugin !== 'function') continue;
			if ((usedPrefix = (match[0] || '')[0])) {
				let noPrefix = m.text.replace(usedPrefix, '');
				let [command, ...args] = noPrefix.trim().split` `.filter((v) => v);
				args = args || [];
				let _args = noPrefix.trim().split` `.slice(1);
				let text = _args.join` `;
				command = (command || '').toLowerCase();
				let fail = plugin.fail || global.dfail; // When failed
				let isAccept =
					plugin.command instanceof RegExp // RegExp Mode?
						? plugin.command.test(command)
						: Array.isArray(plugin.command) // Array?
							? plugin.command.some((cmd) =>
									cmd instanceof RegExp // RegExp in Array?
										? cmd.test(command)
										: cmd === command
								)
							: typeof plugin.command === 'string' // String?
								? plugin.command === command
								: false;

				if (!isAccept) continue;
				m.plugin = name;
				if (!isOwner && (m.chat in global.db.data.chats || m.sender in global.db.data.users)) {
					let chat = global.db.data.chats[m.chat];
					if (name != 'tools-delete.js' && chat?.isBanned) return; // Except this
				}
				if (plugin.rowner && plugin.owner && !(isROwner || isOwner)) {
					// Both Owner
					fail('owner', m, this);
					continue;
				}
				if (plugin.rowner && !isROwner) {
					// Real Owner
					fail('rowner', m, this);
					continue;
				}
				if (plugin.owner && !isOwner) {
					// Number Owner
					fail('owner', m, this);
					continue;
				}
				if (plugin.premium && !isPrems) {
					// Premium
					fail('premium', m, this);
					continue;
				}
				if (plugin.group && !m.isGroup) {
					// Group Only
					fail('group', m, this);
					continue;
				} else if (plugin.botAdmin && !isBotAdmin) {
					// You Admin
					fail('botAdmin', m, this);
					continue;
				} else if (plugin.admin && !isAdmin) {
					// User Admin
					fail('admin', m, this);
					continue;
				}
				if (plugin.private && m.isGroup) {
					// Private Chat Only
					fail('private', m, this);
					continue;
				}
				if (plugin.register == true && _user.registered == false) {
					// Butuh daftar?
					fail('unreg', m, this);
					continue;
				}
				m.isCommand = true;
				let xp = 'exp' in plugin ? parseInt(plugin.exp) : 17; // XP Earning per command
				if (xp > 200)
					m.reply('Ngecit -_-'); // Hehehe
				else m.exp += xp;
				if (!isPrems && plugin.limit && (global.db.data.users[m.sender]?.limit ?? 20) < plugin.limit * 1) {
					this.reply(m.chat, `[❗]Your limit has run out, please buy via *${usedPrefix}buy limit*`, m);
					continue; // Limit habis
				}
				if (plugin.level > (_user?.level || 0)) {
	this.reply(m.chat, `[💬] Level required ${plugin.level} to use this command\n*Your level:* ${_user?.level || 0} 📊`, m);
	continue; // If the level has not been reached
}

				let extra = {
					match,
					usedPrefix,
					noPrefix,
					_args,
					args,
					command,
					text,
					conn: this,
					participants,
					groupMetadata,
					user,
					bot,
					isROwner,
					isOwner,
					isRAdmin,
					isAdmin,
					isBotAdmin,
					isPrems,
					chatUpdate,
					__dirname: ___dirname,
					__filename,
				};
				try {
					await plugin.call(this, m, extra);
					if (!isPrems) m.limit = m.limit || plugin.limit || false;
				} catch (e) {
					// Error occured
					m.error = e;
					console.error(e);
					if (e) {
						let text = format(e);
						if (e.name)
							for (let [jid] of global.owner.filter(([number, _, isDeveloper]) => isDeveloper && number)) {
								let data = (await conn.onWhatsApp(jid))[0] || {};
								if (data.exists)
									m.reply(
										`*🗂️ Plugin:* ${m.plugin}\n*👤 Sender:* ${m.sender}\n*💬 Chat:* ${m.chat}\n*💻 Command:* ${usedPrefix}${command} ${args.join(' ')}\n📄 *Error Logs:*\n\n\`\`\`${text}\`\`\``.trim(),
										data.jid
									);
							}
						m.reply(text);
					}
				} finally {
					if (typeof plugin.after === 'function') {
						try {
							await plugin.after.call(this, m, extra);
						} catch (e) {
							console.error(e);
						}
					}
					if (m.limit) m.reply(+m.limit + ' Limit used ✔️');
				}
				break;
			}
		}
	} catch (e) {
		console.error(e);
	} finally {
		let user,
			stats = global.db.data.stats;

		if (m) {
			if (m.sender && (user = global.db.data.users[m.sender])) {
				user.exp += Number(m.exp || 0);
				user.limit -= Number(m.limit || 0);
			}

			if (m.plugin) {
				const now = Date.now();

				stats[m.plugin] = {
					total: 0,
					success: 0,
					last: 0,
					lastSuccess: 0,
					...stats[m.plugin],
				};

				stats[m.plugin].total++;
				stats[m.plugin].last = now;

				if (!m.error) {
					stats[m.plugin].success++;
					stats[m.plugin].lastSuccess = now;
				}
			}
		}

		try {
			await (await import(`./lib/print.js`)).default(m, this);
		} catch (e) {
			console.log(m, m.quoted, e);
		}
		// Fire-and-forget: awaiting the read receipt here blocked the
		// whole message pipeline on a network round trip for EVERY
		// incoming message — in a busy group that made replies crawl.
		if (global.db.data.settings[this.user?.jid]?.autoread) conn.readMessages([m.key]).catch(() => {});
	}
}

/**
 * Handle groups participants update
 * @param {import('baileys').BaileysEventMap<unknown>['group-participants.update']} groupsUpdate
 */
export async function participantsUpdate({ id, participants, action, simulate = false }) {
	// if (id in conn.chats) return // First login will spam
	if (this.isInit && !simulate) return;
	if (global.db.data == null) await loadDatabase();
	let chat = global.db.data.chats[id] || {};
	let text = '';
	// Only fetch group metadata when a welcome/bye or detect message will
	// actually be sent. Fetching it for every participants update (e.g.
	// during a sub-bot history sync) floods WhatsApp with groupMetadata
	// queries, trips its 429 rate-overlimit, and each failure surfaced as
	// an unhandledRejection. A failed fetch degrades to {} (empty @desc).
	const needsMetadata = ((action === 'add' || action === 'remove') && chat.welcome) || ((action === 'promote' || action === 'demote') && chat.detect);
	if (!needsMetadata) return;
	const groupMetadata = (conn.chats[id] || {}).metadata || (await this.groupMetadata(id).catch(() => ({})));
	switch (action) {
		case 'add':
		case 'remove':
			if (chat.welcome) {
				for (let user of participants) {
					user = this.getJid(user?.phoneNumber || user.id);
					const tamnel = await this.profilePictureUrl(user, 'image', 'buffer');
					text = (action === 'add' ? chat.sWelcome || this.welcome || conn.welcome || 'Welcome, @user!' : chat.sBye || this.bye || conn.bye || 'Bye, @user!')
						.replace('@user', `@${user.split('@')[0]}`)
						.replace('@subject', this.getName(id))
						.replace('@desc', groupMetadata.desc || '');
					this.adReply(id, text, tamnel, null, { title: action == 'add' ? '💌 WELCOME' : '🐾 BYE', description: action == 'add' ? 'YES THE LOAD OF THE GROUP INCREASED1 :(' : 'BYE ! :)' });
				}
			}
			break;
		case 'promote':
		case 'demote':
			for (let users of participants) {
				let user = this.getJid(users?.phoneNumber || users.id);
				text = (
					action === 'promote'
						? chat.sPromote || this.spromote || conn.spromote || '@user ```is now Admin```'
						: chat.sDemote || this.sdemote || conn.sdemote || '@user ```is no longer Admin```'
				)
					.replace('@user', '@' + user.split('@')[0])
					.replace('@subject', this.getName(id))
					.replace('@desc', groupMetadata.desc || '');
				if (chat.detect) this.sendMessage(id, { text, mentions: this.parseMention(text) });
			}
			break;
	}
}
/**
 * Handle groups update
 * @param {import('baileys').BaileysEventMap<unknown>['groups.update']} groupsUpdate
 */
export async function groupsUpdate(groupsUpdate) {
	for (const groupUpdate of groupsUpdate) {
		const id = groupUpdate.id;
		if (!id) continue;
		let chats = global.db.data.chats[id],
			text = '';
		if (!chats?.detect) continue;
		if (groupUpdate.desc) text = (chats.sDesc || this.sDesc || conn.sDesc || '```Description has been changed to```\n@desc').replace('@desc', groupUpdate.desc);
		if (groupUpdate.subject) text = (chats.sSubject || this.sSubject || conn.sSubject || '```Subject has been changed to```\n@subject').replace('@subject', groupUpdate.subject);
		if (groupUpdate.icon) text = (chats.sIcon || this.sIcon || conn.sIcon || '```Icon has been changed to```').replace('@icon', groupUpdate.icon);
		if (groupUpdate.revoke) text = (chats.sRevoke || this.sRevoke || conn.sRevoke || '```Group link has been changed to```\n@revoke').replace('@revoke', groupUpdate.revoke);
		if (!text) continue;
		await this.sendMessage(id, { text, mentions: this.parseMention(text) });
	}
}

export async function deleteUpdate(message) {
	try {
		const { fromMe, id, participant } = message;
		if (fromMe) return;
		let msg = this.serializeM(this.loadMessage(id));
		if (!msg) return;
		let chat = global.db.data.chats[msg.chat];
		if (!chat?.delete) return;
		await this.reply(
			msg.chat,
			`Detected @${participant.split`@`[0]} has deleted a message\nTo disable this feature, type\n*.enable delete*\n\nتم رصد @${participant.split`@`[0]} قام بحذف رسالة\nلإيقاف هذه الميزة، اكتب\n*.enable delete*`.trim(),
			msg,
			{
				mentions: [participant],
			}
		);
		this.copyNForward(msg.chat, msg).catch((e) => console.log(e, msg));
	} catch (e) {
		console.error(e);
	}
}

global.dfail = (type, m, conn) => {
	let msg = {
		rowner: 'Only Developer - This command is for the bot developer only\nهذا الأمر مخصص للمطور فقط',
owner: 'Only Owner - This command is for the bot owner only\nهذا الأمر مخصص لمالك البوت فقط',
premium: 'Only Premium - This command is for premium users only\nهذا الأمر مخصص للمستخدمين المميزين فقط',
group: 'Group Chat - This command can only be used in groups\nهذا الأمر يعمل داخل المجموعات فقط',
private: 'Private Chat - This command can only be used in private chat\nهذا الأمر يعمل في المحادثة الخاصة فقط',
admin: 'Only Admin - This command is for group admins only\nهذا الأمر مخصص للمشرفين فقط',
botAdmin: 'Only Bot Admin - This command requires the bot to be an admin\nهذا الأمر يتطلب أن يكون البوت مشرفاً',
unreg: 'Hello! 👋 You need to register in the bot database first before using this feature\nWrite .daftar Name.age to register\n\nمرحباً! 👋 يجب عليك التسجيل في قاعدة بيانات البوت أولاً قبل استخدام هذه الميزة\nاكتب .daftar الاسم.العمر للتسجيل',
restrict: 'Restrict - This feature has not been activated in this chat\nهذه الميزة غير مفعّلة في هذه المحادثة',
	}[type];
	if (msg) return conn.reply(m.chat, msg, m);
};

let file = global.__filename(import.meta.url, true);
watchFile(file, async () => {
	unwatchFile(file);
	console.log(chalk.redBright("Update 'handler.js'"));
	if (global.reloadHandler) console.log(await global.reloadHandler());
});
