const $ = s => document.querySelector(s), H = window.Humanizer, DATA = window.STUDIO_DATA;
const HUMANIZE = new Set(["suggest-posts", "li-post", "li-comment", "li-reply", "li-dm", "li-carousel", "li-repurpose", "li-human"]);
DATA.skills["suggest-posts"] = {
  description: "Suggests five ready-to-post LinkedIn posts in your voice, drawn from your voice profile and past posts. Optional: tell it a focus or a recent event.",
  body: `# suggest-posts: five posts you could publish this week

Using the VOICE PROFILE, the user's past posts and any focus they give, propose FIVE different posts.
- Each post has a different angle (opinion, story, how-to, lesson, behind-the-scenes) and a different hook formula from hooks.json.
- Base each on something the voice profile or past posts show the user really believes, does or has results from. Never invent facts, numbers, clients or quotes: write [your number] / [your story] where a real detail is needed.
- If the user gave no focus, choose topics from their voice profile. If there is no voice profile and no past posts, ask them to click "Learn my voice" first and stop.
- Write each in full following the post rules below, 800 to 1300 characters, ending on one thing.
- Put all five inside ONE <final> block, each starting with a line "POST 1 | hook #N name | angle", then the post, with a line of ===== between posts. Outside <final>, add one sentence saying which post you would publish first and why.

` + (DATA.skills["li-post"]?.body || ""),
  extras: DATA.skills["li-post"]?.extras || ""
};
const store = { get: (k, d = "") => localStorage.getItem("studio." + k) ?? d, set: (k, v) => localStorage.setItem("studio." + k, v) };
const PREAMBLE = `You are running inside a standalone web app, not Claude Code. The skill below was written for Claude Code, so adapt it:
- You have no shell, no files and no browser. Ignore any instruction to run commands, open or save files, or use ~/.claude/... paths. The app already ran or will run the humanizer for you.
- The user's voice profile (if any) is given below under VOICE PROFILE. If it says NONE, follow the skill's "no voice yet" step: ask for three of their own posts. When you have them, write the finished voice file inside <voice>...</voice> tags (the app saves it) and tell them it is saved.
- Put the single paste-ready deliverable inside <final>...</final> tags, exactly as it should be pasted (for several comments or DMs, all of them together in one <final>). Put everything else (hook options, which one you'd use, questions, notes) outside the tags. If you need to ask a question first, ask it and write no <final>.
- Never claim you posted anything. Nothing goes on LinkedIn until the user pastes it themselves.
- Never invent numbers, clients, results or quotes; use [your number] style placeholders.`;

function pastPosts(name) {
  if (!HUMANIZE.has(name) || name === "li-human") return "";
  let posts; try { posts = JSON.parse(store.get("posts", "[]")); } catch { posts = []; }
  const pick = [], seen = new Set();
  while (pick.length < Math.min(8, posts.length)) { const i = Math.floor(Math.random() * posts.length); if (!seen.has(i)) { seen.add(i); pick.push(posts[i]); } }
  let out = "", total = 0;
  for (const p of pick) { if (total + p.length > 7000) break; out += p + "\n\n-----\n\n"; total += p.length; }
  return out ? "=== THE USER'S OWN PAST POSTS (match their rhythm, openers and attitude; never copy lines or reuse their facts) ===\n" + out : "";
}
function systemPrompt(name) {
  const s = DATA.skills[name];
  return [PREAMBLE, "Today is " + new Date().toISOString().slice(0, 10) + ".", `=== SKILL: ${name} ===\n${s.body}`,
    s.extras ? "=== SKILL REFERENCE FILES ===\n" + s.extras : "", "=== VOICE PROFILE ===\n" + (store.get("voice").trim() || "NONE"), pastPosts(name), ["li-profile", "suggest-posts", "li-plan", "li-audit"].includes(name) && store.get("profile") ? "=== THE USER'S LINKEDIN PROFILE DATA (from their export) ===\n" + store.get("profile") : ""].filter(Boolean).join("\n\n");
}

async function callModel(system, messages) {
  const prov = store.get("prov", "gemini"), key = store.get("key"), model = store.get("model") || (prov === "gemini" ? "gemini-flash-latest" : "");
  if (!key && !(prov === "openai" && /localhost|127\.0\.0\.1/.test(store.get("base")))) throw new Error("Add your API key first: click Settings.");
  let res, j;
  if (prov === "gemini") {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })), generationConfig: { temperature: 0.7, maxOutputTokens: 4000 } })
    });
    j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 429 ? "Gemini free-tier rate limit reached. Wait a minute and try again." : "Gemini: " + (j.error?.message || res.statusText));
    const c = j.candidates?.[0];
    const text = (c?.content?.parts || []).map(p => p.text || "").join("");
    if (!text) throw new Error("Gemini returned no text" + (c?.finishReason ? " (" + c.finishReason + ")" : j.promptFeedback?.blockReason ? " (blocked: " + j.promptFeedback.blockReason + ")" : "") + ".");
    return text;
  }
  res = await fetch(store.get("base").replace(/\/$/, "") + "/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) },
    body: JSON.stringify({ model, max_tokens: 4000, temperature: 0.7, messages: [{ role: "system", content: system }, ...messages] })
  });
  j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 429 ? "Rate limit reached. Wait a minute and try again." : (j.error?.message || res.statusText));
  return j.choices[0].message.content;
}

const extract = (tag, t) => { const m = t.match(new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*(?:</${tag}>|$)`)); return m ? m[1] : null; };
function pack(r) { return { checks: Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, { score: Math.round(v[0]), note: v[1] }])), overall: Math.round(r.overall), verdict: r.verdict }; }
function humanize(text) {
  const [cleaned, report] = H.clean(text);
  return { text: cleaned.replace(/\n+$/, ""), report, before: pack(H.score(text)), after: pack(H.score(cleaned)), rewrite: H.flags(cleaned).map(([line, why]) => ({ line, why })) };
}

async function run(skill, messages) {
  const system = systemPrompt(skill);
  const reply = await callModel(system, messages);
  const final = extract("final", reply);
  let h = null;
  if (final && HUMANIZE.has(skill)) {
    h = humanize(final);
    if (h.rewrite.length) {   // one automatic repair pass for the shapes a script can't fix
      const notes = h.rewrite.map(r => `- ${r.line ? "line " + r.line : "whole text"}: ${r.why}`).join("\n");
      try {
        const fixed = await callModel(system, [...messages, { role: "assistant", content: reply }, { role: "user", content: `[app] The humanizer cleaned your <final> and flagged shapes it can't fix by script:\n${notes}\n\nCleaned text:\n<cleaned>\n${h.text}\n</cleaned>\n\nRewrite only what is flagged, keep the meaning, facts and voice. Reply with the full text inside <final></final> and nothing else.` }]);
        const f2 = extract("final", fixed);
        if (f2) { const h2 = humanize(f2); if (h2.after.overall >= h.after.overall || h2.rewrite.length < h.rewrite.length) { h2.before = h.before; h = h2; h.repaired = true; } }
      } catch (e) { /* keep the first result if the second call fails (e.g. rate limit) */ }
    }
  }
  const voice = extract("voice", reply);
  if (voice) store.set("voice", voice.trim());
  const text = reply.replace(/<final>[\s\S]*?(?:<\/final>|$)/, "").replace(/<voice>[\s\S]*?(?:<\/voice>|$)/, "[voice profile saved]").trim();
  return { reply, text, final, humanized: h };
}

// ---------------- UI
let skill = null, msgs = [], busy = false;
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const add = (c, x) => { const e = el("div", "msg " + c, x); $("#thread").append(e); e.scrollIntoView(); return e; };
function pick(name) {
  skill = name; msgs = []; $("#thread").innerHTML = ""; $("#title").textContent = "/" + name; $("#hint").textContent = DATA.skills[name].description;
  document.querySelectorAll(".sk").forEach(b => b.classList.toggle("on", b.dataset.n === name)); $("#in").focus();
}
function result(r) {
  const h = r.humanized, out = h ? h.text : r.final, box = el("div", "res");
  box.append(el("pre", null, out));
  const bar = el("div", "bar"), cp = el("button", "btn", "Copy"); cp.onclick = () => { navigator.clipboard.writeText(out); cp.textContent = "Copied"; }; bar.append(cp);
  const lg = el("button", "btn", "Log as posted"); lg.onclick = () => { store.set("log", store.get("log") + `- ${new Date().toISOString().slice(0, 10)}  ${skill}: ${out.split("\n")[0].slice(0, 160)}\n`); lg.textContent = "Logged"; lg.disabled = true; }; bar.append(lg);
  box.append(bar);
  if (h) {
    const v = h.after; bar.append(el("span", "pill " + v.verdict.split(":")[0].replace(/ /g, "_"), `humanizer ${h.before.overall} → ${v.overall} · ${v.verdict.split(":")[0]}`));
    if (h.repaired) bar.append(el("span", "pill", "auto-rewrote flagged lines"));
    const d = el("details"); d.append(el("summary", null, "Humanizer details"));
    for (const [k, c] of Object.entries(v.checks)) { const row = el("div", "chk"); row.append(el("span", null, k)); const i = el("i"), b = el("b"); b.style.width = c.score + "%"; i.append(b); row.append(i, el("span", null, c.score)); row.title = c.note; d.append(row); }
    const rp = h.report, ch = []; if (rp.dashes) ch.push(rp.dashes + " em dashes"); if (rp.hidden) ch.push(rp.hidden + " hidden chars");
    rp.swaps.forEach(s => ch.push(`${s[1]} → ${s[2]}`)); rp.cuts.forEach(s => ch.push(`cut "${s[1]}"`));
    if (ch.length) d.append(el("div", null, "Changed: " + ch.join(", ")));
    if (h.rewrite.length) d.append(el("div", null, "Still flagged: " + h.rewrite.map(x => x.why).join("; ")));
    d.append(el("div", null, "Five local checks, not an AI-detector. Nothing is posted for you: paste it into LinkedIn yourself.")); box.append(d);
  }
  $("#thread").append(box); box.scrollIntoView();
}
$("#f").onsubmit = async e => {
  e.preventDefault(); const t = $("#in").value.trim(); if (!t || !skill || busy) return;
  busy = true; $("#go").disabled = true; add("user", t); msgs.push({ role: "user", content: t }); $("#in").value = "";
  const w = add("bot", "Working…");
  try { const r = await run(skill, msgs); w.remove(); msgs.push({ role: "assistant", content: r.reply }); if (r.text) add("bot", r.text); if (r.final) result(r); }
  catch (x) { w.className = "msg err"; w.textContent = x.message; msgs.pop(); }
  busy = false; $("#go").disabled = false;
};
$("#in").onkeydown = e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("#f").requestSubmit(); };
$("#newBtn").onclick = () => pick(skill);
$("#voiceBtn").onclick = () => { $("#vt").value = store.get("voice"); $("#vd").showModal(); };
$("#vc").onclick = () => $("#vd").close(); $("#vs").onclick = () => { store.set("voice", $("#vt").value.trim()); $("#vd").close(); };
$("#logBtn").onclick = () => { $("#lt").textContent = store.get("log") || "Nothing logged yet."; $("#ld").showModal(); }; $("#lc").onclick = () => $("#ld").close();
const syncProv = () => { $("#burl").hidden = $("#prov").value !== "openai"; };
$("#prov").onchange = syncProv;
function openSettings() { $("#prov").value = store.get("prov", "gemini"); $("#key").value = store.get("key"); $("#model").value = store.get("model"); $("#base").value = store.get("base"); syncProv(); $("#sd").showModal(); }
$("#setBtn").onclick = openSettings; $("#sc").onclick = () => $("#sd").close();
$("#ss").onclick = () => { ["prov", "key", "model", "base"].forEach(k => store.set(k, $("#" + (k === "prov" ? "prov" : k)).value.trim())); $("#sd").close(); };
for (const n of ["suggest-posts", ...Object.keys(DATA.skills).filter(k => k !== "suggest-posts")]) { const b = el("button", "sk", n); b.dataset.n = n; b.append(el("small", null, DATA.skills[n].description.split(/\. /)[0].slice(0, 90))); b.onclick = () => pick(n); $("#skills").append(b); }
pick("suggest-posts");
add("bot", store.get("key") ? (store.get("voice") ? "Pick a skill on the left. Try suggest-posts for five ready posts in your voice." : "Next: click Learn my voice and give it your past posts.") : "Welcome. Step 1: click Settings and paste your free Gemini key from aistudio.google.com/apikey. Step 2: click Learn my voice and give it your past posts. Step 3: use suggest-posts.");

// ---------------- learn my voice
function parseCSV(t) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(f); f = ""; if (row.length > 1 || row[0]) rows.push(row); row = []; }
    else f += c; }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const colOf = (head, re) => head.findIndex(h => re.test(h));
function tableFrom(text) { const rows = parseCSV(text.replace(/^\uFEFF/, "")); if (rows.length < 2) return { head: [], rows: [] }; return { head: rows[0].map(h => h.trim().toLowerCase()), rows: rows.slice(1) }; }
// minimal zip reader: LinkedIn's export is a normal zip (stored or deflate)
async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), out = {};
  let e = u8.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("Not a valid zip file.");
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true);
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.slice(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    const base = name.split("/").pop().toLowerCase(); if (!/\.csv$/.test(base) || !/^(profile|positions|skills|shares|comments|reactions)\.csv$/.test(base)) continue;
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), data = u8.slice(start, start + csize);
    out[base] = method === 0 ? new TextDecoder().decode(data) : new TextDecoder().decode(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  }
  return out;
}
function absorb(files, got) {   // files: {basename: csvText}
  for (const [name, text] of Object.entries(files)) {
    const { head, rows } = tableFrom(text); if (!rows.length) continue;
    const pick = re => colOf(head, re), cell = (r, c) => (c >= 0 ? (r[c] || "").trim() : "");
    if (/^shares/.test(name)) { const c = pick(/sharecommentary|commentary/); rows.forEach(r => { const t = cell(r, c); if (t.length > 60) got.posts.push(t); }); }
    else if (/^comments/.test(name)) { const c = pick(/message|comment/); rows.forEach(r => { const t = cell(r, c); if (t.length > 25) got.comments.push(t); }); }
    else if (/^profile/.test(name)) { const r = rows[0], g = re => cell(r, pick(re)); got.profile.push(`Name: ${g(/first/)} ${g(/last/)}\nHeadline: ${g(/headline/)}\nIndustry: ${g(/industry/)}\nAbout: ${g(/summary/)}`); }
    else if (/^positions/.test(name)) { rows.slice(0, 6).forEach(r => got.profile.push(`Role: ${cell(r, pick(/^title/))} at ${cell(r, pick(/company/))}. ${cell(r, pick(/description/))}`.slice(0, 400))); }
    else if (/^skills/.test(name)) { const c = pick(/^name/); got.profile.push("Skills: " + rows.slice(0, 25).map(r => cell(r, c)).filter(Boolean).join(", ")); }
    else if (/^reactions/.test(name)) { const c = pick(/type/); rows.forEach(r => { const t = cell(r, c) || "UNKNOWN"; got.reactions[t] = (got.reactions[t] || 0) + 1; }); }
  }
}
const asStatus = m => { $("#as").textContent = m; };
$("#learnBtn").onclick = () => {
  let posts = []; try { posts = JSON.parse(store.get("posts", "[]")); } catch {}
  $("#ap").value = posts.join("\n---\n"); $("#aa").value = store.get("about");
  asStatus(posts.length ? `${posts.length} posts saved from last time.` : ""); $("#ad").showModal();
};
$("#ac").onclick = () => $("#ad").close();
$("#af").onchange = async e => {
  const got = { posts: [], comments: [], profile: [], reactions: {} };
  try {
    for (const file of e.target.files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".zip")) absorb(await unzip(await file.arrayBuffer()), got);
      else if (lower.endsWith(".csv")) absorb({ [lower]: await file.text() }, got);
      else got.posts.push(...(await file.text()).split(/\n-{3,}\n/).map(s => s.trim()).filter(s => s.length > 60));
    }
  } catch (x) { return asStatus("Could not read that file: " + x.message); }
  if (got.posts.length) $("#ap").value = ($("#ap").value.trim() ? $("#ap").value.trim() + "\n---\n" : "") + got.posts.join("\n---\n");
  if (got.comments.length) store.set("comments", JSON.stringify(got.comments.slice(0, 80).map(c => c.slice(0, 500))));
  if (got.profile.length) store.set("profile", got.profile.join("\n").slice(0, 6000));
  if (Object.keys(got.reactions).length) store.set("reactions", JSON.stringify(got.reactions));
  const rc = Object.values(got.reactions).reduce((a, b) => a + b, 0);
  asStatus(`Loaded: ${got.posts.length} posts, ${got.comments.length} comments, ${got.profile.length ? "profile details" : "no profile file"}, ${rc} reactions. Now click Build my voice.`);
};
$("#ab").onclick = async () => {
  const posts = $("#ap").value.split(/\n-{3,}\n/).map(s => s.trim()).filter(s => s.length > 60).slice(0, 60).map(s => s.slice(0, 1800));
  const about = $("#aa").value.trim();
  if (posts.length < 3 && !about && !store.get("profile")) return asStatus("Add at least 3 posts, upload your export, or describe yourself in box 2.");
  $("#ab").disabled = true; asStatus("Analysing your posts…");
  try {
    store.set("posts", JSON.stringify(posts)); store.set("about", about);
    const sample = posts.slice(0, 25).map((p, i) => `POST ${i + 1}:\n${p.slice(0, 1200)}`).join("\n\n").slice(0, 22000);
    const sys = `You build a LinkedIn voice profile for one person from their real posts. Be specific and observational: quote their actual recurring words, openers, sentence rhythm, emoji and punctuation habits, typical post length and structure, stance and humour. Never invent facts, numbers, clients or beliefs that the posts or the about-text do not show; write "unknown" instead. Fill in this template exactly (keep its headings), replacing the blanks, and in "My posts" paste the 3 posts that sound most like them, in full.\n\n${DATA.skills["li-post"].extras.split("--- FILE: voice-template.md ---")[1] || ""}\n\nAlso add a section "## How my best posts are built" with 4 to 6 concrete patterns you see (hook type, structure, closer). Reply with the finished file inside <voice></voice> and nothing else.`;
    let comments = []; try { comments = JSON.parse(store.get("comments", "[]")); } catch {}
    let rx = {}; try { rx = JSON.parse(store.get("reactions", "{}")); } catch {}
    const extra = (store.get("profile") ? `\n\nMY LINKEDIN PROFILE (from my export):\n${store.get("profile")}` : "") +
      (comments.length ? `\n\nCOMMENTS I WROTE ON OTHER PEOPLE'S POSTS (${comments.length}):\n- ${comments.slice(0, 30).join("\n- ").slice(0, 8000)}` : "") +
      (Object.keys(rx).length ? `\n\nMY REACTIONS BY TYPE (counts only, no content): ${JSON.stringify(rx)}` : "");
    const out = await callModel(sys + (comments.length ? '\nAdd a section "## How I talk in comments" based on the comments given.' : ""), [{ role: "user", content: `ABOUT ME:\n${about || "(not given)"}\n\nMY POSTS (${posts.length}):\n\n${sample}${extra}` }]);
    const v = extract("voice", out); if (!v) throw new Error("The model did not return a voice profile. Try again.");
    store.set("voice", v.trim()); asStatus(`Done. Voice saved from ${posts.length} posts. Review it under Voice, then try "suggest-posts".`);
  } catch (x) { asStatus("Error: " + x.message); }
  $("#ab").disabled = false;
};
