/* wordle - Developed by acidvegas in Python (https://github.com/acidvegas) */
/* utils.js */

const $         = (id) => document.getElementById(id);
const ROWS      = 6;
const COLS      = 5;
const RANK      = { absent: 1, present: 2, correct: 3 };
const KEY_ROWS  = ['qwertyuiop', ' asdfghjkl ', '>zxcvbnm<'];
const FLIP_MS   = 300;
const ARCADE    = document.body.dataset.arcade || ''; // acid-arcade-db public URL, empty in standalone mode

let authToken = store('wordle_auth') || '';
let me        = null;
let game      = null; // last state from the server
let current   = '';   // letters typed in the active row
let busy      = false;
let countdown = null;
let authMode  = 'login';
let captchaId = null;

function store(key, value) {
	try {
		if (value === undefined) return localStorage.getItem(key);
		if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
	} catch (e) { return null; }
}

async function api(path, body) {
	const opts = { headers: { 'X-Auth-Token': authToken } };
	if (body !== undefined) {
		opts.method  = 'POST';
		opts.headers['Content-Type'] = 'application/json';
		opts.body    = JSON.stringify(body);
	}
	const res  = await fetch(path, opts);
	const data = await res.json().catch(() => ({ error: 'server error' }));
	if (!res.ok && !data.error) data.error = 'server error';
	return data;
}

function avatar(userId) {
	return ARCADE && userId ? `<img class="avatar" src="${ARCADE}/avatar/${userId}" alt="">` : '';
}

function toast(text, ms = 1200, say = text) {
	const el = document.createElement('div');
	el.className   = 'toast';
	el.textContent = text;
	$('toasts').prepend(el);
	setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 300); }, ms);
	announce(say);
}

function announce(text) { // screen reader only, appended so back to back messages are all read
	const el = Object.assign(document.createElement('div'), { textContent: text });
	$('sr-live').appendChild(el);
	setTimeout(() => el.remove(), 5000);
}

function labelTile(tile, i, letter, state) {
	tile.setAttribute('aria-label', `Letter ${i + 1}, ${letter ? letter + (state ? ', ' + state : '') : 'empty'}`);
}

/* Board and keyboard */

function buildBoard() {
	const board = $('board');
	board.innerHTML = '';
	for (let r = 0; r < ROWS; r++) {
		const row = document.createElement('div');
		row.className = 'row';
		row.setAttribute('role', 'group');
		row.setAttribute('aria-label', `Guess ${r + 1}`);
		for (let c = 0; c < COLS; c++) {
			const tile = Object.assign(document.createElement('div'), { className: 'tile' });
			tile.setAttribute('role', 'img');
			labelTile(tile, c);
			row.appendChild(tile);
		}
		board.appendChild(row);
	}
}

function buildKeyboard() {
	const kb = $('keyboard');
	for (const line of KEY_ROWS) {
		const row = document.createElement('div');
		row.className = 'kb-row';
		for (const ch of line) {
			if (ch === ' ') { row.appendChild(Object.assign(document.createElement('div'), { className: 'spacer' })); continue; }
			const key = document.createElement('button');
			key.className = 'key';
			if (ch === '>') { key.classList.add('wide'); key.textContent = 'Enter'; key.dataset.key = 'Enter'; }
			else if (ch === '<') { key.classList.add('wide'); key.innerHTML = '<svg><use href="#i-back"/></svg>'; key.dataset.key = 'Backspace'; key.setAttribute('aria-label', 'Backspace'); }
			else { key.textContent = ch; key.dataset.key = ch; }
			row.appendChild(key);
		}
		kb.appendChild(row);
	}
	kb.addEventListener('click', (e) => { const key = e.target.closest('.key'); if (key) { press(key.dataset.key); key.blur(); } });
}

function rowEl(r) { return $('board').children[r]; }

function paintKeyboard() {
	const best = {};
	for (const g of game.guesses) {
		[...g.word].forEach((ch, i) => {
			const l = ch.toLowerCase();
			if (!best[l] || RANK[g.result[i]] > RANK[best[l]]) best[l] = g.result[i];
		});
	}
	document.querySelectorAll('.key[data-key]').forEach((k) => {
		k.classList.remove('correct', 'present', 'absent');
		if (best[k.dataset.key]) k.classList.add(best[k.dataset.key]);
		if (k.dataset.key.length === 1) k.setAttribute('aria-label', k.dataset.key.toUpperCase() + (best[k.dataset.key] ? ', ' + best[k.dataset.key] : ''));
	});
}

function paintRow(r, guess) {
	[...rowEl(r).children].forEach((tile, i) => {
		tile.textContent = guess.word[i];
		tile.className   = `tile ${guess.result[i]}`;
		labelTile(tile, i, guess.word[i], guess.result[i]);
	});
}

function paintTyping() {
	const r = game.guesses.length;
	if (r >= ROWS) return;
	[...rowEl(r).children].forEach((tile, i) => {
		tile.textContent = current[i] || '';
		tile.className   = current[i] ? 'tile filled' : 'tile';
		labelTile(tile, i, current[i]);
	});
}

function render() {
	buildBoard();
	game.guesses.forEach((g, r) => paintRow(r, g));
	paintTyping();
	paintKeyboard();
	syncHard();
}

function reveal(r, guess) {
	return new Promise((resolve) => {
		const tiles = [...rowEl(r).children];
		tiles.forEach((tile, i) => {
			setTimeout(() => {
				tile.classList.add('flip');
				setTimeout(() => { tile.textContent = guess.word[i]; tile.className = `tile flip ${guess.result[i]}`; labelTile(tile, i, guess.word[i], guess.result[i]); }, 250);
			}, i * FLIP_MS);
		});
		setTimeout(resolve, (COLS - 1) * FLIP_MS + 500);
	});
}

function shake() {
	const row = rowEl(game.guesses.length);
	row.classList.remove('shake');
	void row.offsetWidth;
	row.classList.add('shake');
}

/* Input */

function press(key) {
	if (busy || !game || game.over || !$('overlay').classList.contains('hidden')) return;
	if (key === 'Enter') return submit();
	if (key === 'Backspace') current = current.slice(0, -1);
	else if (/^[a-z]$/i.test(key) && current.length < COLS) current += key.toUpperCase();
	else return;
	paintTyping();
}

async function submit() {
	if (current.length < COLS) { shake(); return toast('Not enough letters'); }
	busy = true;
	const r    = game.guesses.length;
	const data = await api('/guess', { guess: current, hard: store('wordle_hard') === 'on', puzzle: game.puzzle });
	if (data.error === 'a new puzzle is out') {
		busy = false;
		toast('A new puzzle is out', 2000);
		return load();
	}
	if (data.error) {
		busy = false;
		shake();
		return toast(data.error.charAt(0).toUpperCase() + data.error.slice(1));
	}
	game    = data;
	current = '';
	await reveal(r, game.guesses[r]);
	announce(`Guess ${r + 1}: ${[...game.guesses[r].word].map((ch, i) => `${ch} ${game.guesses[r].result[i]}`).join(', ')}`);
	paintKeyboard();
	syncHard();
	busy = false;
	if (game.over) finish(true);
}

function finish(fresh) {
	if (game.solved) {
		const row = rowEl(game.guesses.length - 1);
		if (fresh) {
			row.classList.add('win');
			toast(['Genius', 'Magnificent', 'Impressive', 'Splendid', 'Great', 'Phew'][game.guesses.length - 1], 1800);
		}
	} else if (fresh) {
		toast(game.answer, 3000, `Out of guesses, the word was ${game.answer}`);
	}
	setTimeout(() => openModal('stats'), fresh ? 1800 : 300);
}

document.addEventListener('keydown', (e) => {
	if (e.ctrlKey || e.metaKey || e.altKey) return;
	if (!$('overlay').classList.contains('hidden')) {
		if (e.key === 'Escape') closeModal();
		return;
	}
	if (e.key === 'Enter' || e.key === 'Backspace' || /^[a-z]$/i.test(e.key)) {
		e.preventDefault();
		press(e.key === 'Enter' || e.key === 'Backspace' ? e.key : e.key.toLowerCase());
	}
});

/* Modals */

function openModal(name) {
	document.querySelectorAll('.modal section').forEach((s) => s.classList.toggle('active', s.dataset.modal === name));
	$('overlay').classList.remove('hidden');
	if (name === 'stats') renderStats();
	if (name === 'leaderboard') loadBoard(document.querySelector('#lb-tabs .active').dataset.board);
	if (name === 'account') renderAccount();
	if (name === 'settings') syncHard();
	if (name === 'account-settings') for (const form of [$('password-form'), $('delete-form')]) { form.reset(); form.querySelector('.form-error').textContent = ''; }
}

function closeModal() { $('overlay').classList.add('hidden'); }

document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openModal(b.dataset.open)));
document.querySelector('.modal-close').addEventListener('click', closeModal);
$('overlay').addEventListener('click', (e) => { if (e.target === $('overlay')) closeModal(); });

/* Stats and sharing */

async function renderStats() {
	const box = $('stats-box');
	$('result-box').classList.toggle('hidden', !game || !game.over);
	$('share-box').classList.toggle('hidden', !game || !game.over);
	if (game && game.over) {
		$('result-title').textContent = game.solved ? `Solved in ${game.guesses.length}` : 'Out of guesses';
		$('answer-word').textContent  = game.answer;
		$('definition').textContent   = game.definition && game.definition.definition ? `${game.definition.part_of_speech ? game.definition.part_of_speech + ': ' : ''}${game.definition.definition}` : '';
		startCountdown();
	}
	if (!me) {
		box.innerHTML = '<h2>Statistics</h2><p class="dim" style="text-align:center">Sign in to track your stats and streaks and get on the leaderboard.</p><button class="btn" id="stats-signin">Sign in</button>';
		$('stats-signin').onclick = () => openModal('account');
		return;
	}
	const s = await api('/stats');
	if (s.error) { box.textContent = s.error; return; }
	const max  = Math.max(1, ...s.distribution);
	const cur  = game && game.solved ? game.guesses.length : 0;
	box.innerHTML = `<h2>Statistics</h2>
		<div class="stat-row">
			<div><b>${s.played}</b><span>Played</span></div>
			<div><b>${s.win_pct}</b><span>Win %</span></div>
			<div><b>${s.streak}</b><span>Current Streak</span></div>
			<div><b>${s.max_streak}</b><span>Max Streak</span></div>
		</div>
		<h3>Guess Distribution</h3>
		<div class="dist">${s.distribution.map((n, i) => `<div class="dist-row"><span>${i + 1}</span><div class="dist-bar${cur === i + 1 ? ' current' : ''}" style="width:${Math.max(7, (n / max) * 100)}%">${n}</div></div>`).join('')}</div>`;
}

function startCountdown() {
	clearInterval(countdown);
	const end  = Date.now() + game.next_in * 1000;
	const tick = () => {
		const left = Math.max(0, Math.round((end - Date.now()) / 1000));
		$('countdown').textContent = [left / 3600, (left % 3600) / 60, left % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
		if (left === 0) { clearInterval(countdown); load(); }
	};
	tick();
	countdown = setInterval(tick, 1000);
}

function shareText() {
	const high  = document.documentElement.dataset.contrast === 'high';
	const light = document.documentElement.dataset.theme === 'light';
	const emoji = { correct: high ? '🟧' : '🟩', present: high ? '🟦' : '🟨', absent: light ? '⬜' : '⬛' };
	const score = game.solved ? game.guesses.length : 'X';
	const grid  = game.guesses.map((g) => g.result.map((r) => emoji[r]).join('')).join('\n');
	return `wordle #${game.puzzle} ${score}/${ROWS}${game.hard ? '*' : ''}\n\n${grid}\n${location.origin}`;
}

async function copyText(text) {
	try {
		await navigator.clipboard.writeText(text);
	} catch (e) { // http pages have no clipboard API
		const ta = Object.assign(document.createElement('textarea'), { value: text });
		ta.style.position = 'fixed';
		ta.style.opacity  = 0;
		document.body.appendChild(ta);
		ta.select();
		document.execCommand('copy');
		ta.remove();
	}
}

$('share-btn').addEventListener('click', async () => {
	const text = shareText();
	if (navigator.share && matchMedia('(pointer: coarse)').matches) {
		try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
	}
	await copyText(text);
	toast('Copied results to clipboard');
});

/* Leaderboard */

async function loadBoard(board) {
	document.querySelectorAll('#lb-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.board === board));
	const body = $('lb-body');
	body.innerHTML = '<p class="dim">Loading...</p>';
	const data = await api(`/leaderboard?board=${board}`);
	if (data.error) { body.textContent = data.error; return; }
	if (!data.players.length) { body.innerHTML = `<p class="dim">${board === 'today' ? 'Nobody has solved today\'s word yet.' : board === 'alltime' ? 'Nobody has played 5 games yet.' : 'No active streaks yet.'}</p>`; return; }
	const cols = {
		today   : [['Guesses', (p) => `${p.tries}${p.hard ? '*' : ''}`]],
		streak  : [['Streak', (p) => p.streak], ['Best', (p) => p.max_streak]],
		alltime : [['Played', (p) => p.played], ['Win %', (p) => p.win_pct], ['Avg', (p) => p.avg ?? '-']]
	}[board];
	const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	body.innerHTML = `<table><tr><th>#</th><th>Player</th>${cols.map((c) => `<th class="num">${c[0]}</th>`).join('')}</tr>${data.players.map((p, i) => `<tr${me && me.username === p.username ? ' class="me"' : ''}><td>${i + 1}</td><td>${avatar(p.user_id)}${esc(p.username)}</td>${cols.map((c) => `<td class="num">${c[1](p)}</td>`).join('')}</tr>`).join('')}</table>${board === 'today' ? '<p class="dim small">* hard mode</p>' : ''}`;
}

document.querySelectorAll('#lb-tabs button').forEach((b) => b.addEventListener('click', () => loadBoard(b.dataset.board)));

/* Settings */

function syncHard() {
	const locked = !!(game && game.guesses.length);
	$('set-hard').checked  = locked ? game.hard : store('wordle_hard') === 'on';
	$('set-hard').disabled = locked;
	$('set-hard').closest('.setting').classList.toggle('disabled', locked);
	$('hard-note').textContent = locked ? 'Can only be changed before your first guess' : 'Revealed hints must be used in later guesses';
}

function applyTheme() {
	const dark = document.documentElement.dataset.theme !== 'light';
	$('set-dark').checked     = dark;
	$('set-contrast').checked = document.documentElement.dataset.contrast === 'high';
	document.querySelector('meta[name="theme-color"]').content = dark ? '#08080f' : '#ffffff';
}

$('set-hard').addEventListener('change', (e) => store('wordle_hard', e.target.checked ? 'on' : 'off'));
$('set-dark').addEventListener('change', (e) => {
	document.documentElement.dataset.theme = e.target.checked ? 'dark' : 'light';
	store('wordle_theme', document.documentElement.dataset.theme);
	applyTheme();
});
$('set-contrast').addEventListener('change', (e) => {
	if (e.target.checked) document.documentElement.dataset.contrast = 'high'; else delete document.documentElement.dataset.contrast;
	store('wordle_contrast', e.target.checked ? 'on' : 'off');
});

/* Account */

function renderAccount() {
	$('account-out').classList.toggle('hidden', !!me);
	$('account-in').classList.toggle('hidden', !me);
	$('account-btn').classList.toggle('signed-in', !!me);
	if (me) {
		$('account-name').textContent = me.username;
		$('account-name').insertAdjacentHTML('afterbegin', avatar(me.user_id));
		$('arcade-account').classList.toggle('hidden', !ARCADE);
		if (ARCADE) $('arcade-account').href = `${ARCADE}/account`;
		$('local-account').classList.toggle('hidden', !!me.user_id); // only acid-arcade-db accounts have a user_id here
		$('apikey-btn').textContent   = me.has_api_key ? 'Replace API key' : 'Create API key';
		$('apikey-box').classList.add('hidden');
	} else {
		setAuthMode(authMode);
	}
}

async function setAuthMode(mode) {
	authMode = mode;
	document.querySelectorAll('#auth-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.auth === mode));
	$('auth-submit').textContent = mode === 'login' ? 'Log in' : 'Sign up';
	$('auth-pass').autocomplete  = mode === 'login' ? 'current-password' : 'new-password';
	$('captcha-box').classList.toggle('hidden', mode === 'login');
	$('auth-error').textContent  = '';
	if (mode === 'signup') loadCaptcha();
}

async function loadCaptcha() {
	const c = await api('/auth/captcha');
	if (c.error) { $('auth-error').textContent = c.error; return; }
	captchaId = c.captcha_id;
	$('captcha-img').innerHTML = c.svg;
	$('auth-captcha').value    = '';
}

document.querySelectorAll('#auth-tabs button').forEach((b) => b.addEventListener('click', () => setAuthMode(b.dataset.auth)));
$('captcha-img').addEventListener('click', loadCaptcha);

$('auth-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const body = { username: $('auth-user').value.trim(), password: $('auth-pass').value };
	if (authMode === 'signup') Object.assign(body, { captcha_id: captchaId, captcha: $('auth-captcha').value });
	const data = await api(`/auth/${authMode}`, body);
	if (data.error) {
		$('auth-error').textContent = data.error;
		if (authMode === 'signup') loadCaptcha();
		return;
	}
	authToken = data.token;
	store('wordle_auth', authToken);
	$('auth-pass').value = '';
	await loadMe();
	closeModal();
	toast(`Signed in as ${me.username}`);
	load();
});

function signedOut() {
	authToken = '';
	me        = null;
	store('wordle_auth', null);
	renderAccount();
	closeModal();
	load();
}

$('logout-btn').addEventListener('click', async () => {
	await api('/auth/logout', {});
	signedOut();
});

$('local-account').addEventListener('click', () => openModal('account-settings'));

$('password-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const form = e.target;
	const data = await api('/auth/password', { password: form.elements.password.value, new_password: form.elements.new_password.value });
	if (data.error) { form.querySelector('.form-error').textContent = data.error; return; }
	authToken = data.token;
	store('wordle_auth', authToken);
	closeModal();
	toast('Password changed');
});

$('delete-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const form = e.target;
	const data = await api('/auth/delete', { password: form.elements.password.value });
	if (data.error) { form.querySelector('.form-error').textContent = data.error; return; }
	signedOut();
	toast('Account deleted');
});

$('apikey-btn').addEventListener('click', async () => {
	const data = await api('/auth/apikey', {});
	if (data.error) return toast(data.error);
	me.has_api_key = true;
	$('apikey').textContent     = data.api_key;
	$('apikey-btn').textContent = 'Replace API key';
	$('api-example').textContent = `curl -H 'Authorization: Bearer ${data.api_key}' ${location.origin}/api/state\n\ncurl -H 'Authorization: Bearer ${data.api_key}' \\\n     -H 'Content-Type: application/json' \\\n     -d '{"guess": "crane"}' ${location.origin}/api/guess`;
	$('apikey-box').classList.remove('hidden');
});

$('apikey').addEventListener('click', async () => { await copyText($('apikey').textContent); toast('Copied API key'); });

async function loadMe(sso = !!ARCADE) {
	if (!authToken && sso) { // signed in on another site of this domain? swap the shared cookie for a session here
		const data = await api('/auth/sso');
		if (!data.error) { authToken = data.token; store('wordle_auth', authToken); }
		sso = false;
	}
	if (!authToken) { me = null; renderAccount(); return; }
	const data = await api('/auth/me');
	me = data.user || null;
	if (!me && !data.error) { // only a real {user: null} means the token is bad, keep it through 503s
		authToken = '';
		store('wordle_auth', null);
		if (sso) return loadMe(true); // stored token went bad, try the shared sign-in once
	}
	renderAccount();
}

/* Startup */

async function load() {
	const data = await api('/state');
	if (data.error) return toast(data.error, 3000);
	game    = data;
	current = '';
	render();
	if (game.over) finish(false);
	else if (!game.guesses.length && !store('wordle_seen_help')) { store('wordle_seen_help', '1'); openModal('help'); }
}

/* TV remote mode: the arrow keys move a highlight over the keys and buttons, and a click or Enter presses it wherever the pointer is.
   Turn it on by opening the page with ?remote=1 (?remote=0 turns it off), it is remembered in this browser */

const remoteParam = new URLSearchParams(location.search).get('remote');
if (remoteParam !== null) store('wordle_remote', remoteParam);
let remotePointer = null; // Pointer position when the highlight last moved, so a shaky air mouse does not clear it

function remoteTargets() {
	const scope = $('overlay').classList.contains('hidden') ? document : $('overlay'); // Only the open window while one is up
	return [...scope.querySelectorAll('button, a[href], input, select')].filter((el) => !el.disabled && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}

function remoteFocus(el) {
	document.querySelectorAll('.remote-focus').forEach((old) => old.classList.remove('remote-focus'));
	el.classList.add('remote-focus');
	remotePointer = null;
	el.focus({ preventScroll: true });
	el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function remoteMove(direction) {
	const targets = remoteTargets(), current = document.querySelector('.remote-focus');
	if (!targets.length) return;
	if (!current || !targets.includes(current)) return remoteFocus(targets.find((el) => el.closest('#keyboard')) || targets[0]); // Start on the keyboard
	const from = current.getBoundingClientRect();
	let best = null, bestScore = Infinity;
	for (const el of targets) {
		if (el === current) continue;
		const to = el.getBoundingClientRect();
		const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
		const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
		const along  = { left: -dx, right: dx, up: -dy, down: dy }[direction];
		const across = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
		if (along <= 1) continue;
		const score = along + across * 2; // Prefer the nearest target that is most in line
		if (score < bestScore) { best = el; bestScore = score; }
	}
	if (best) remoteFocus(best);
}

if (store('wordle_remote') === '1') {
	document.addEventListener('keydown', (e) => {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const current = document.querySelector('.remote-focus');
		if (e.key === 'Enter' && current && remoteTargets().includes(current)) { // The phone remote's OK
			e.preventDefault();
			e.stopImmediatePropagation();
			return current.click();
		}
		const direction = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
		if (!direction || (e.target.matches('input') && (direction === 'left' || direction === 'right'))) return; // Still moves the caret
		e.preventDefault();
		e.stopImmediatePropagation();
		remoteMove(direction);
	}, true);

	document.addEventListener('click', (e) => { // The air mouse's OK clicks wherever the pointer is
		const el = document.querySelector('.remote-focus');
		if (!e.isTrusted || !el || el.contains(e.target) || !remoteTargets().includes(el)) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		el.click();
	}, true);

	document.addEventListener('mousemove', (e) => {
		remotePointer ??= [e.screenX, e.screenY];
		if (Math.hypot(e.screenX - remotePointer[0], e.screenY - remotePointer[1]) < 40) return;
		document.querySelectorAll('.remote-focus').forEach((el) => el.classList.remove('remote-focus'));
	});
}

buildKeyboard();
buildBoard();
applyTheme();
loadMe().then(load);
setInterval(() => { if (ARCADE && me && document.visibilityState === 'visible') api('/auth/me').catch(() => {}); }, 30000); // keeps a signed in player online on the arcade

/* ---------- keep the screen on ---------- */

(function () {
	if (!navigator.wakeLock) return;
	let lock = null;
	function hold() { // the browser lets go when the page is hidden, and some only allow it after a tap
		if (lock || document.hidden) return;
		navigator.wakeLock.request('screen').then(function (l) { lock = l; l.addEventListener('release', function () { lock = null; }); }).catch(function () {});
	}
	document.addEventListener('visibilitychange', hold);
	document.addEventListener('click', hold);
	document.addEventListener('touchend', hold);
	hold();
})();
