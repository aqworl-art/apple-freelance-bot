
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;
const CHANNEL = "@Applefreelanceinfo";
const CHANNEL_URL = "https://t.me/Applefreelanceinfo";

const mainMenu = {
  keyboard: [
    ["🎯 Kerjakan Tugas", "➕ Buat Tugas"],
    ["📋 Tugas Saya", "📸 Kirim Bukti"],
    ["👥 Referral", "💬 Kontak Admin"],
    ["💸 Penarikan", "💳 Top Up"]
  ],
  resize_keyboard: true
};

const adminMenu = {
  keyboard: [
    ["🎯 Kerjakan Tugas", "➕ Buat Tugas"],
    ["📋 Tugas Saya", "📸 Kirim Bukti"],
    ["👥 Referral", "💬 Kontak Admin"],
    ["💸 Penarikan", "💳 Top Up"],
    ["🛠 Panel Admin"]
  ],
  resize_keyboard: true
};

const joinKeyboard = {
  inline_keyboard: [
    [{ text: "Gabung Channel", url: CHANNEL_URL }],
    [{ text: "Cek Keanggotaan", callback_data: "check_membership" }]
  ]
};

const rp = (n) =>
  "Rp" + Number(n || 0).toLocaleString("id-ID");

const button = (text, data) => ({
  text,
  callback_data: data
});

const blocked = (u) =>
  !u || !["active"].includes(String(u.status));

function hashCode(code) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

async function db(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

async function telegram(method, body) {
  if (!BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN belum diatur.");

  const response = await fetch(
    `https://api.telegram.org/bot${BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6000)
    }
  );

  const result = await response.json();

  if (!response.ok || !result.ok) {
    const error = new Error(
      `Telegram ${method}: ${result.description || response.status}`
    );

    error.permanent =
      response.status < 500 && response.status !== 429;

    throw error;
  }

  return result;
}

async function sendMessage(chatId, text, replyMarkup = null) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text: String(text).slice(0, 4000),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function answerCallback(callbackId, text = "") {
  try {
    await telegram("answerCallbackQuery", {
      callback_query_id: callbackId,
      text: String(text).slice(0, 180)
    });
  } catch (error) {
    console.error("Callback answer:", error.message);
  }
}

async function notify(chatId, text, markup = null) {
  if (!chatId) return;

  try {
    return await sendMessage(chatId, text, markup);
  } catch (error) {
    console.error("Notification failed:", error.message);
    return null;
  }
}

const getUser = (telegramId) =>
  db(
    supabase
      .from("users")
      .select("*")
      .eq("telegram_id", String(telegramId))
      .maybeSingle()
  );

const setSession = (id, state) =>
  db(
    supabase.from("af_sessions").upsert({
      telegram_id: String(id),
      state
    })
  );

const getSession = (id) =>
  db(
    supabase
      .from("af_sessions")
      .select("state")
      .eq("telegram_id", String(id))
      .maybeSingle()
  );

const clearSession = (id) =>
  db(
    supabase
      .from("af_sessions")
      .delete()
      .eq("telegram_id", String(id))
  );

function menuFor(user) {
  return user.role === "admin" ? adminMenu : mainMenu;
}

// a failed stat shows "-" so /start never breaks
const stat = (p) => p.then(({ data, count, error }) => (error ? null : count ?? data)).catch(() => null);

async function dashboard(u, from) {
  const head = { count: "exact", head: true };
  const wib = 7 * 3600 * 1000;
  const today = new Date(Math.floor((Date.now() + wib) / 864e5) * 864e5 - wib).toISOString(); // 00:00 WIB
  const [takenToday, created, rejected, earned] = await Promise.all([
    stat(supabase.from("submissions").select("*", head).eq("worker_id", u.id).gte("created_at", today)),
    stat(supabase.from("tasks").select("*", head).eq("employer_id", u.id)),
    stat(supabase.from("submissions").select("*", head).eq("worker_id", u.id).eq("status", "rejected")),
    stat(supabase.from("af_ledger").select("amount").eq("user_ref", String(u.id)).eq("kind", "reward"))
  ]);
  const total = earned && rp(earned.reduce((sum, r) => sum + Number(r.amount), 0));
  const name = from.first_name || u.full_name || "Teman";

  return `👋 Halo, ${name}! Selamat datang di 𝗔𝗣𝗣𝗟𝗘 𝗙𝗥𝗘𝗘𝗟𝗔𝗡𝗖𝗘 ✨

╭━━━━━━━━━━━━━━━━━╮
      👤 𝗔𝗞𝗨𝗡 𝗦𝗔𝗬𝗔 👤
╰━━━━━━━━━━━━━━━━━╯

├ Nama: ${name}
├ ID Akun: ${u.account_id}
├ ID Telegram: ${from.id}
└ Username: ${from.username ? "@" + from.username : "-"}

💰 Saldo: ${rp(u.balance)}
├ ✅ Tugas Selesai: ${u.total_completed || 0}
├ 📅 Tugas Diambil Hari Ini: ${takenToday ?? "-"}
├ 📥 Tugas Dibuat: ${created ?? "-"}
├ 💸 Total Pendapatan: ${total ?? "-"}
├ ⚠️ Ditolak: ${rejected ?? "-"}
├ 👥 Referral: ${u.referral_count || 0}
└ ⭐ Rating: ${Number(u.rating) ? u.rating : "Belum ada"}

⚡ Apple Freelance • kerja ringan, cuan jalan`;
}

// --------------------------------------------------
// REGISTRATION
// --------------------------------------------------

async function startRegistration(message) {
  const telegramId = String(message.from.id);

  const code = crypto.randomInt(0, 1000000)
    .toString()
    .padStart(6, "0");

  const { error } = await supabase
    .from("registration_challenges")
    .upsert({
      telegram_id: telegramId,
      code_hash: hashCode(code),
      expires_at: new Date(Date.now() + 120000).toISOString(),
      attempts: 0,
      captcha_verified: false
    });

  if (error) throw error;

  await sendMessage(
    message.chat.id,
    `Verifikasi Apple Freelance\n\n` +
    `Kode CAPTCHA: ${code}\n\n` +
    `Masukkan kode dalam 2 menit.\n` +
    `Maksimal 3 percobaan.`
  );
}

async function handleCaptcha(message) {
  const telegramId = String(message.from.id);
  const entered = String(message.text || "").trim();

  const result = await db(
    supabase.rpc("af_captcha", {
      p_telegram: telegramId,
      p_hash: /^\d{6}$/.test(entered) ? hashCode(entered) : ""
    })
  );

  if (result === "none") {
    return startRegistration(message);
  }

  if (result === "ok" || result === "done") {
    return sendMessage(
      message.chat.id,
      "CAPTCHA berhasil!\n\nGabung channel Apple Freelance Info, lalu tekan Cek Keanggotaan.",
      joinKeyboard
    );
  }

  return sendMessage(
    message.chat.id,
    result === "expired"
      ? "Kode kedaluwarsa atau percobaan habis. Kirim /start untuk mencoba lagi."
      : `Kode salah. Sisa percobaan: ${result}.`
  );
}

async function handleMembershipCheck(callback) {
  const telegramId = String(callback.from.id);
  const chatId = callback.message.chat.id;

  const challenge = await db(
    supabase
      .from("registration_challenges")
      .select("*")
      .eq("telegram_id", telegramId)
      .maybeSingle()
  );

  if (
    !challenge ||
    !challenge.captcha_verified ||
    Date.now() > new Date(challenge.expires_at).getTime()
  ) {
    await answerCallback(callback.id, "Sesi berakhir. Kirim /start lagi.");
    return;
  }

  const membership = await telegram("getChatMember", {
    chat_id: CHANNEL,
    user_id: telegramId
  });

  const member = membership.result;

  const isMember =
    member.status === "creator" ||
    member.status === "administrator" ||
    member.status === "member" ||
    (member.status === "restricted" && member.is_member === true);

  if (!isMember) {
    await answerCallback(callback.id, "Belum bergabung dengan channel.");

    return sendMessage(
      chatId,
      "Gabung dahulu ke channel Apple Freelance Info.",
      joinKeyboard
    );
  }

  // Ignore duplicates. Existing role, balance and account data are preserved.
  const { error } = await supabase
    .from("users")
    .upsert(
      {
        telegram_id: telegramId,
        username: callback.from.username || null,
        full_name: [
          callback.from.first_name,
          callback.from.last_name
        ].filter(Boolean).join(" "),
        role: "worker"
      },
      {
        onConflict: "telegram_id",
        ignoreDuplicates: true
      }
    );

  if (error) throw error;

  await db(
    supabase
      .from("registration_challenges")
      .delete()
      .eq("telegram_id", telegramId)
  );

  const user = await getUser(telegramId);

  await answerCallback(callback.id, "Keanggotaan berhasil diverifikasi.");

  return sendMessage(
    chatId,
    (await dashboard(user, callback.from)) + "\n\nSelamat datang di Apple Freelance.",
    menuFor(user)
  );
}

// --------------------------------------------------
// TASK WIZARD
// --------------------------------------------------

const prompts = {
  type: "Jenis tugas?\nContoh: Follow TikTok, Subscribe YouTube, Kunjungi Website.",
  quota: "Jumlah slot? (1-1000)",
  reward: "Reward per tugas dalam Rupiah? (100-1000000, angka saja)",
  link: "Link tugas? (http:// atau https://)",
  desc: "Instruksi tugas? (maksimal 1000 karakter)"
};

const steps = Object.keys(prompts);

function validate(step, value) {
  if (step === "quota") {
    return /^\d+$/.test(value) &&
      Number(value) >= 1 &&
      Number(value) <= 1000;
  }

  if (step === "reward") {
    return /^\d+$/.test(value) &&
      Number(value) >= 100 &&
      Number(value) <= 1000000;
  }

  if (step === "link") {
    try {
      const url = new URL(value);

      return (
        value.length <= 500 &&
        ["http:", "https:"].includes(url.protocol)
      );
    } catch {
      return false;
    }
  }

  return (
    value.length > 0 &&
    value.length <= (step === "type" ? 60 : 1000)
  );
}

async function sendStep(chatId, state) {
  if (state.step !== "confirm") {
    return sendMessage(chatId, prompts[state.step]);
  }

  const total = Number(state.quota) * Number(state.reward);

  return sendMessage(
    chatId,
    `Ringkasan Tugas\n\n` +
    `Jenis: ${state.type}\n` +
    `Slot: ${state.quota}\n` +
    `Reward: ${rp(state.reward)}\n` +
    `Total anggaran: ${rp(total)}\n` +
    `Link: ${state.link}\n` +
    `Instruksi: ${state.desc}`,
    {
      inline_keyboard: [[
        button("Terbitkan", `publish:${state.nonce}`),
        button("Batal", "cancel")
      ]]
    }
  );
}

async function handleWizard(chatId, id, text, state, messageId) {
  if (state.step === "confirm") {
    return sendStep(chatId, state);
  }

  if (state.last === messageId) {
    return sendStep(chatId, state);
  }

  if (!validate(state.step, text)) {
    return sendMessage(
      chatId,
      "Input tidak valid.\n\n" + prompts[state.step]
    );
  }

  state[state.step] = text;
  state.last = messageId;
  state.nonce = String(messageId);

  state.step =
    steps[steps.indexOf(state.step) + 1] || "confirm";

  await setSession(id, state);

  return sendStep(chatId, state);
}

// --------------------------------------------------
// TASK LISTING
// --------------------------------------------------

async function listClaims(chatId, user) {
  const claims = await db(
    supabase
      .from("submissions")
      .select("id,task_id")
      .eq("worker_id", user.id)
      .eq("status", "claimed")
      .gt("expires_at", new Date().toISOString())
  );

  if (!claims.length) {
    return sendMessage(chatId, "Tidak ada klaim aktif.", menuFor(user));
  }

  const tasks = await db(
    supabase
      .from("tasks")
      .select("id,title")
      .in("id", claims.map((claim) => claim.task_id))
  );

  const rows = claims.map((claim) => {
    const task = tasks.find((item) => item.id === claim.task_id);

    return [
      button(
        task?.title || "Tugas",
        `pick:${claim.id}`
      )
    ];
  });

  return sendMessage(
    chatId,
    "Pilih tugas, lalu kirim satu foto bukti:",
    { inline_keyboard: rows }
  );
}

async function ownerPending(subId, user) {
  const sub = await db(
    supabase
      .from("submissions")
      .select("*")
      .eq("id", subId)
      .eq("status", "pending")
      .maybeSingle()
  );

  if (!sub) return null;

  const task = await db(
    supabase
      .from("tasks")
      .select("*")
      .eq("id", sub.task_id)
      .eq("employer_id", user.id)
      .maybeSingle()
  );

  return task ? { sub, task } : null;
}

// --------------------------------------------------
// PROOF DELIVERY
// --------------------------------------------------

async function sendProof(sub, task, ownerTelegramId) {
  const worker = await db(
    supabase
      .from("users")
      .select("telegram_id,account_id")
      .eq("id", sub.worker_id)
      .single()
  );

  // Avoid sending the same proof repeatedly when already delivered.
  let photoDelivered = Boolean(sub.employer_message_id);

  if (!photoDelivered && sub.worker_message_id) {
    try {
      const forwarded = await telegram("forwardMessage", {
        chat_id: ownerTelegramId,
        from_chat_id: worker.telegram_id,
        message_id: sub.worker_message_id
      });

      await db(
        supabase
          .from("submissions")
          .update({
            employer_message_id: forwarded.result.message_id
          })
          .eq("id", sub.id)
      );

      photoDelivered = true;
    } catch (error) {
      console.error("Forward photo failed:", error.message);
    }
  }

  if (!photoDelivered && sub.proof_file_id) {
    try {
      const sent = await telegram("sendPhoto", {
        chat_id: ownerTelegramId,
        photo: sub.proof_file_id
      });

      await db(
        supabase
          .from("submissions")
          .update({
            employer_message_id: sent.result.message_id
          })
          .eq("id", sub.id)
      );

      photoDelivered = true;
    } catch (error) {
      console.error("Send photo failed:", error.message);
    }
  }

  if (!photoDelivered) return false;

  if (sub.employer_notice_id) return true;

  const notice = await sendMessage(
    ownerTelegramId,
    `Bukti Tugas\n\n` +
    `Tugas: ${task.title}\n` +
    `Pekerja: ${worker.account_id || "-"}\n` +
    `Reward: ${rp(task.reward)}`,
    {
      inline_keyboard: [[
        button("Acc Tugas", `ok:${sub.id}`),
        button("Tolak", `no:${sub.id}`)
      ]]
    }
  );

  await db(
    supabase
      .from("submissions")
      .update({
        employer_notice_id: notice.result.message_id
      })
      .eq("id", sub.id)
  );

  return true;
}

async function handlePhoto(message, user) {
  const id = String(message.from.id);
  const session = await getSession(id);

  if (session?.state?.step !== "proof") {
    return listClaims(message.chat.id, user);
  }

  if (!message.photo?.length) {
    return sendMessage(message.chat.id, "Kirim foto sebagai bukti.");
  }

  const subId = session.state.sub;
  const photo = message.photo[message.photo.length - 1];

  let sub = await db(
    supabase
      .from("submissions")
      .update({
        status: "pending",
        proof_file_id: photo.file_id,
        worker_message_id: message.message_id,
        delete_after: new Date(Date.now() + 6 * 3600 * 1000).toISOString()
      })
      .eq("id", subId)
      .eq("worker_id", user.id)
      .eq("status", "claimed")
      .gt("expires_at", new Date().toISOString())
      .select()
  ).then((rows) => rows[0] || null);

  // Recover a retry of the same photo.
  if (!sub) {
    sub = await db(
      supabase
        .from("submissions")
        .select("*")
        .eq("id", subId)
        .eq("worker_id", user.id)
        .eq("status", "pending")
        .eq("worker_message_id", message.message_id)
        .maybeSingle()
    );
  }

  if (!sub) {
    await clearSession(id);

    return sendMessage(
      message.chat.id,
      "Klaim sudah tidak aktif.",
      menuFor(user)
    );
  }

  const task = await db(
    supabase
      .from("tasks")
      .select("*")
      .eq("id", sub.task_id)
      .single()
  );

  const owner = await db(
    supabase
      .from("users")
      .select("telegram_id")
      .eq("id", task.employer_id)
      .single()
  );

  const delivered = await sendProof(
    sub,
    task,
    owner.telegram_id
  );

  await clearSession(id);

  return sendMessage(
    message.chat.id,
    delivered
      ? "Bukti berhasil dikirim. Menunggu persetujuan pembuat tugas."
      : "Bukti tersimpan, tetapi belum berhasil dikirim ke pembuat tugas. Ia bisa mencoba mengirim ulang melalui Tugas Saya.",
    menuFor(user)
  );
}

// --------------------------------------------------
// EMPLOYER TASK HISTORY
// --------------------------------------------------

async function myTasks(chatId, user) {
  const tasks = await db(
    supabase
      .from("tasks")
      .select("*")
      .eq("employer_id", user.id)
      .order("created_at", { ascending: false })
      .limit(15)
  );

  if (!tasks.length) {
    return sendMessage(chatId, "Kamu belum membuat tugas.", menuFor(user));
  }

  const taskIds = tasks.map((task) => task.id);

  const submissions = await db(
    supabase
      .from("submissions")
      .select("id,task_id,status,created_at")
      .in("task_id", taskIds)
      .eq("status", "pending")
  );

  const lines = [];
  const rows = [];

  for (const task of tasks) {
    const pending = submissions.filter(
      (sub) => sub.task_id === task.id
    );

    lines.push(
      `${task.title}\n` +
      `Status: ${task.status}\n` +
      `Slot tersisa: ${task.slots_left ?? "-"}\n` +
      `Dana ditahan: ${rp(task.reserved_budget)}\n` +
      `Bukti menunggu: ${pending.length}`
    );

    for (const sub of pending) {
      rows.push([
        button(
          `Lihat bukti: ${task.title}`.slice(0, 60),
          `proof:${sub.id}`
        )
      ]);
    }

    if (task.status === "open") {
      rows.push([
        button(
          `Batalkan: ${task.title}`.slice(0, 50),
          `ask:${task.id}`
        )
      ]);
    }
  }

  return sendMessage(
    chatId,
    "Tugas Saya\n\n" + lines.join("\n\n"),
    rows.length ? { inline_keyboard: rows } : menuFor(user)
  );
}

// --------------------------------------------------
// REVIEW
// --------------------------------------------------

async function review(chatId, telegramId, subId, approve, reason) {
  const result = await db(
    supabase.rpc("af_review", {
      p_sub: subId,
      p_reviewer: telegramId,
      p_approve: approve,
      p_reason: reason
    })
  );

  if (result?.worker) {
    await notify(
      result.worker,
      approve
        ? `Tugas disetujui. ${rp(result.reward)} masuk ke saldo.`
        : `Tugas ditolak.\nAlasan: ${reason || "Tidak diberikan."}`
    );
  }

  return sendMessage(
    chatId,
    approve
      ? "Tugas disetujui."
      : "Penolakan disimpan.",
    mainMenu
  );
}

// --------------------------------------------------
// ADMIN PANEL
// --------------------------------------------------

async function adminPanel(chatId, user) {
  if (user.role !== "admin") {
    return sendMessage(chatId, "Akses ditolak.");
  }

  const [
    users,
    tasks,
    openTasks,
    submissions,
    pendingReports
  ] = await Promise.all([
    supabase.from("users").select("*", { count: "exact", head: true }),
    supabase.from("tasks").select("*", { count: "exact", head: true }),
    supabase.from("tasks").select("*", { count: "exact", head: true }).eq("status", "open"),
    supabase.from("submissions").select("*", { count: "exact", head: true }),
    supabase.from("reports").select("*", { count: "exact", head: true }).eq("status", "pending")
  ]);

  for (const result of [users, tasks, openTasks, submissions, pendingReports]) {
    if (result.error) throw result.error;
  }

  return sendMessage(
    chatId,
    `APPLE FREELANCE — ADMIN\n\n` +
    `Total pengguna: ${users.count || 0}\n` +
    `Total tugas: ${tasks.count || 0}\n` +
    `Tugas terbuka: ${openTasks.count || 0}\n` +
    `Total pengajuan: ${submissions.count || 0}\n` +
    `Laporan menunggu: ${pendingReports.count || 0}\n\n` +
    `Akses admin aktif untuk akun ini.`,
    adminMenu
  );
}

async function adminUserLookup(chatId, user, telegramId) {
  if (user.role !== "admin") {
    return sendMessage(chatId, "Akses ditolak.");
  }

  if (!/^\d+$/.test(telegramId)) {
    return sendMessage(chatId, "Format: /adminuser TELEGRAM_ID");
  }

  const target = await getUser(telegramId);

  if (!target) {
    return sendMessage(chatId, "Pengguna tidak ditemukan.");
  }

  return sendMessage(
    chatId,
    `Detail Pengguna\n\n` +
    `Account ID: ${target.account_id || "-"}\n` +
    `Telegram ID: ${target.telegram_id}\n` +
    `Username: ${target.username || "-"}\n` +
    `Nama: ${target.full_name || "-"}\n` +
    `Role: ${target.role}\n` +
    `Status: ${target.status}\n` +
    `Saldo: ${rp(target.balance)}\n` +
    `Tugas selesai: ${target.total_completed || 0}`
  );
}

// --------------------------------------------------
// CALLBACK HANDLER
// --------------------------------------------------

async function handleTaskCallback(callback) {
  const chatId = callback.message?.chat?.id;
  const id = String(callback.from.id);
  const data = String(callback.data || "");

  await answerCallback(callback.id, "Diproses");

  if (data === "check_membership") {
    return handleMembershipCheck(callback);
  }

  const user = await getUser(id);

  if (!user || blocked(user)) {
    return notify(chatId, "Akun tidak aktif.");
  }

  const [action, ref] = data.split(":");

  if (action === "cancel") {
    await clearSession(id);
    return sendMessage(chatId, "Dibatalkan.", menuFor(user));
  }

  if (action === "publish") {
    if (user.role === "worker") {
      return sendMessage(chatId, "Akun worker tidak dapat menerbitkan tugas.");
    }

    const result = await db(
      supabase.rpc("af_publish", {
        p_employer: user.id,
        p_telegram: id,
        p_nonce: ref
      })
    );

    return sendMessage(
      chatId,
      result
        ? "Tugas berhasil diterbitkan."
        : "Draf sudah diproses atau tidak ditemukan. Periksa Tugas Saya.",
      menuFor(user)
    );
  }

  if (action === "view") {
    const task = await db(
      supabase
        .from("tasks")
        .select("*")
        .eq("id", ref)
        .maybeSingle()
    );

    if (
      !task ||
      !task.af_funded ||
      task.status !== "open" ||
      task.slots_left < 1
    ) {
      return sendMessage(chatId, "Tugas sudah tidak tersedia.");
    }

    return sendMessage(
      chatId,
      `${task.title}\n` +
      `Reward: ${rp(task.reward)}\n` +
      `Slot: ${task.slots_left}/${task.quota}\n` +
      `Link: ${task.task_link}\n\n` +
      `${task.description}`,
      {
        inline_keyboard: [[
          button("Ambil Tugas", `take:${task.id}`)
        ]]
      }
    );
  }

  if (action === "ask") {
    return sendMessage(
      chatId,
      "Batalkan tugas? Dana untuk slot yang belum diambil akan dikembalikan.",
      {
        inline_keyboard: [[
          button("Ya, batalkan", `stop:${ref}`)
        ]]
      }
    );
  }

  if (action === "stop") {
    const refund = await db(
      supabase.rpc("af_cancel", {
        p_task: ref,
        p_owner: user.id
      })
    );

    return sendMessage(
      chatId,
      `Tugas dibatalkan.\nDikembalikan: ${rp(refund)}`,
      menuFor(user)
    );
  }

  if (action === "proof") {
    const found = await ownerPending(ref, user);

    if (!found) {
      return sendMessage(chatId, "Bukti tidak tersedia atau bukan milikmu.");
    }

    const delivered = await sendProof(
      found.sub,
      found.task,
      id
    );

    if (!delivered) {
      return sendMessage(chatId, "Foto belum dapat dikirim. Coba lagi.");
    }

    return;
  }

  if (action === "pick") {
    const sub = await db(
      supabase
        .from("submissions")
        .select("id")
        .eq("id", ref)
        .eq("worker_id", user.id)
        .eq("status", "claimed")
        .gt("expires_at", new Date().toISOString())
        .maybeSingle()
    );

    if (!sub) {
      return sendMessage(chatId, "Klaim sudah tidak aktif.");
    }

    await setSession(id, {
      step: "proof",
      sub: sub.id
    });

    return sendMessage(chatId, "Kirim satu FOTO bukti untuk tugas ini.");
  }

  if (action === "take") {
    await db(
      supabase.rpc("af_claim", {
        p_task: ref,
        p_worker: user.id
      })
    );

    await sendMessage(
      chatId,
      "Tugas berhasil diambil. Bukti harus dikirim dalam 2 jam."
    );

    return listClaims(chatId, user);
  }

  if (action === "ok") {
    return review(chatId, id, ref, true, null);
  }

  if (action === "no") {
    const found = await ownerPending(ref, user);

    if (!found) {
      return sendMessage(chatId, "Bukti tidak tersedia atau bukan milikmu.");
    }

    await setSession(id, {
      step: "reject",
      sub: ref
    });

    return sendMessage(chatId, "Tulis alasan penolakan maksimal 500 karakter.");
  }
}

// --------------------------------------------------
// MESSAGE HANDLER
// --------------------------------------------------

async function handleMessage(message) {
  if (!message?.from || !message?.chat) return;
  if (message.chat.type !== "private") return;

  const id = String(message.from.id);
  const raw = String(message.text || "").trim();
  const isButton = adminMenu.keyboard.flat().includes(raw);
  const text = isButton ? raw.replace(/^[^A-Za-z]+/, "") : raw;

  const user = await getUser(id);

  if (!user) {
    if (text === "/start") {
      return startRegistration(message);
    }

    return handleCaptcha(message);
  }

  if (blocked(user)) {
    return sendMessage(message.chat.id, "Akun kamu tidak aktif.");
  }

  if (text === "/start") {
    await clearSession(id);

    return sendMessage(
      message.chat.id,
      await dashboard(user, message.from),
      menuFor(user)
    );
  }

  if (text === "/admin" || text === "Panel Admin") {
    return adminPanel(message.chat.id, user);
  }

  if (text.startsWith("/adminuser")) {
    if (user.role !== "admin") {
      return sendMessage(message.chat.id, "Akses ditolak.");
    }

    return adminUserLookup(
      message.chat.id,
      user,
      text.split(/\s+/)[1] || ""
    );
  }

  if (message.photo) {
    return handlePhoto(message, user);
  }

  if (text === "Buat Tugas") {
    if (user.role === "worker") {
      return sendMessage(
        message.chat.id,
        "Fitur ini hanya tersedia untuk akun employer."
      );
    }

    await setSession(id, { step: "type" });

    return sendMessage(message.chat.id, prompts.type);
  }

  if (text === "Kirim Bukti") {
    await clearSession(id);
    return listClaims(message.chat.id, user);
  }

  if (text === "Tugas Saya") {
    await clearSession(id);
    return myTasks(message.chat.id, user);
  }

  if (text === "Kerjakan Tugas") {
    await clearSession(id);

    await db(supabase.rpc("af_expire")).catch((e) => console.error(e.message));

    const tasks = await db(
      supabase
        .from("tasks")
        .select("id,title,reward,quota,slots_left")
        .eq("status", "open")
        .eq("af_funded", true)
        .gt("slots_left", 0)
        .neq("employer_id", user.id)
        .order("created_at", { ascending: false })
        .limit(20)
    );

    if (!tasks.length) {
      return sendMessage(
        message.chat.id,
        "Belum ada tugas tersedia.",
        menuFor(user)
      );
    }

    return sendMessage(
      message.chat.id,
      "Tugas tersedia:",
      {
        inline_keyboard: tasks.map((task) => [
          button(
            `${task.title} • ${rp(task.reward)} • ${task.slots_left}/${task.quota}`.slice(0, 60),
            `view:${task.id}`
          )
        ])
      }
    );
  }

  if (["Referral", "Kontak Admin", "Penarikan", "Top Up"].includes(text)) {
    await clearSession(id);

    return sendMessage(
      message.chat.id,
      `Fitur ${text} belum aktif.`,
      menuFor(user)
    );
  }

  const session = await getSession(id);
  const state = session?.state;

  if (state?.step === "reject" && text) {
    if (text.length > 500) {
      return sendMessage(message.chat.id, "Alasan maksimal 500 karakter.");
    }

    await review(
      message.chat.id,
      id,
      state.sub,
      false,
      text
    );

    await clearSession(id);
    return;
  }

  if (prompts[state?.step]) {
    return handleWizard(
      message.chat.id,
      id,
      text,
      state,
      message.message_id
    );
  }

  return sendMessage(
    message.chat.id,
    "Pilih menu Apple Freelance.",
    menuFor(user)
  );
}

// --------------------------------------------------
// NETLIFY WEBHOOK
// --------------------------------------------------

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      body: "Method Not Allowed"
    };
  }

  const headers = event.headers || {};

  const secretHeader = Object.entries(headers).find(
    ([key]) =>
      key.toLowerCase() === "x-telegram-bot-api-secret-token"
  )?.[1];

  if (!WEBHOOK_SECRET || secretHeader !== WEBHOOK_SECRET) {
    return {
      statusCode: 401,
      body: "Unauthorized"
    };
  }

  let update;

  try {
    update = JSON.parse(event.body || "{}");
  } catch {
    return {
      statusCode: 400,
      body: "Invalid JSON"
    };
  }

  if (!Number.isSafeInteger(update.update_id)) {
    return {
      statusCode: 200,
      body: "Ignored"
    };
  }

  const reply = (statusCode) => ({
    statusCode,
    body: statusCode === 200 ? "OK" : "Retry"
  });

  const updatesTable = () => supabase.from("af_updates");

  try {
    const state = await db(
      supabase.rpc("af_begin_update", {
        p_id: update.update_id
      })
    );

    if (state !== "new") {
      return reply(state === "done" ? 200 : 503);
    }

    if (update.callback_query) {
      await handleTaskCallback(update.callback_query);
    } else if (update.message) {
      await handleMessage(update.message);
    }

    await db(
      updatesTable()
        .update({ done: true })
        .eq("update_id", update.update_id)
    );

    return reply(200);
  } catch (error) {
    console.error(
      "Webhook error:",
      error.code || "",
      error.message
    );

    const permanent =
      error.permanent ||
      error.code === "P0001" ||
      /^(22|23|42|PGRST2)/.test(error.code || "");

    if (!permanent) {
      try {
        await db(
          updatesTable()
            .delete()
            .eq("update_id", update.update_id)
        );
      } catch (deleteError) {
        console.error("Update cleanup:", deleteError.message);
      }

      return reply(500);
    }

    const chat =
      update.message?.chat?.id ||
      update.callback_query?.message?.chat?.id;

    if (chat) {
      await notify(
        chat,
        error.code === "P0001"
          ? error.message
          : "Terjadi kesalahan. Silakan hubungi admin."
      );
    }

    try {
      await db(
        updatesTable()
          .update({ done: true })
          .eq("update_id", update.update_id)
      );
    } catch (markError) {
      console.error("Update mark:", markError.message);
    }

    return reply(200);
  }
};
