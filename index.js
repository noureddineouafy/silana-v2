console.log('🐾 Starting...');

import { Worker } from 'worker_threads';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { watchFile, unwatchFile } from 'fs';
import readline from 'readline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rl = readline.createInterface(process.stdin, process.stdout);

let worker = null;
let running = false;
let restartTimer = null;
let failStreak = 0;
let startedAt = 0;

function start(file) {
	if (running) return;
	running = true;
	startedAt = Date.now();
	const full = join(__dirname, file);

	if (worker) worker.terminate();
	worker = new Worker(full);
	if (restartTimer) {
		clearTimeout(restartTimer);
		restartTimer = null;
	}

	worker.on('message', (msg) => {
		console.log('[MESSAGE]', msg);

		if (msg === 'restart' || msg === 'reset') {
			restart();
		}
	});

	worker.on('exit', (code) => {
		console.log('❗ Worker exited with code', code);
		running = false;
		if (code !== 0) {
			// Fast restart with backoff (was a flat 30-minute wait):
			// 10s, 20s, 40s... capped at 2 min; a worker that survived
			// at least 5 minutes resets the streak.
			if (Date.now() - startedAt > 5 * 60 * 1000) failStreak = 0;
			const delay = Math.min(10000 * 2 ** failStreak, 120000);
			failStreak++;
			console.log(`⏳ Auto restart in ${Math.round(delay / 1000)}s...`);
			restartTimer = setTimeout(() => restart(), delay);
		}
		watchFile(full, () => {
			unwatchFile(full);
			console.log('♻️ File updated → Restarting...');
			start(file);
		});
	});

	if (!rl.listenerCount('line')) {
		rl.on('line', (line) => {
			const cmd = line.trim().toLowerCase();
			if (!cmd) return;

			if (cmd === 'exit') {
				console.log('⛔ Exiting...');
				worker?.terminate();
				process.exit(0);
			}
			if (cmd === 'restart' || cmd === 'reset') {
				console.log('🍃Restart...');
				restart();
			}

			worker?.postMessage(cmd);
		});
	}
}

function restart() {
	if (worker) {
		try {
			worker.terminate();
		} catch {}
	}
	running = false;

	start('main.js');
}

start('main.js');
