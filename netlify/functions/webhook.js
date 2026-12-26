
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

async function telegram(method, body) {
  const response = await fetch(
    `https://api.telegram.org/bot${BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }
  );

  const result = await response.json();

  if (!response.ok || !result.ok) {
    throw new Error(`Telegram ${method}: ${result.description || response.status}`);
  }

  return result;
}

async function sendMessage(chatId, text, replyMarkup = null) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function answerCallback(callbackId, text) {
  return telegram("answerCallbackQuery", {
    callback_query_id: callbackId,
    text
  });
}

const mainMenu = {
  keyboard: [
    ["Kerjakan Tugas", "Buat Tugas"],
    ["Referral", "Kontak Admin"],
    ["Penarikan", "Top Up"]
  ],
  resize_keyboard: true
};

const joinKeyboard = {
  inline_keyboard: [
    [
      {
        text: "Gabung Channel",
        url: CHANNEL_URL
      }
    ],
    [
      {
        text: "Cek Keanggotaan",
        callback_data: "check_membership"
      }
    ]
  ]
};

function hashCode(code) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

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
    `Verifikasi Apple Freelance\n\nKode CAPTCHA: ${code}\n\nMasukkan dalam 2 menit. Maksimal 3 percobaan.`
  );
}

async function handleCaptcha(message) {
  const telegramId = String(message.from.id);

  const { data: challenge, error } = await supabase
    .from("registration_challenges")
    .select("*")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (error) throw error;

  if (!challenge) {
    await startRegistration(message);
    return;
  }

  if (challenge.captcha_verified) {
    await sendMessage(
      message.chat.id,
      "CAPTCHA sudah berhasil. Silakan bergabung ke channel Apple Freelance Info.",
      joinKeyboard
    );
    return;
  }

  if (
    Date.now() > new Date(challenge.expires_at).getTime() ||
    challenge.attempts >= 3
  ) {
    await supabase
      .from("registration_challenges")
      .delete()
      .eq("telegram_id", telegramId);

    await sendMessage(
      message.chat.id,
      "Kode kedaluwarsa atau percobaan habis. Kirim /start untuk kode baru."
    );
    return;
  }

  const entered = String(message.text || "").trim();
  const validFormat = /^\d{6}$/.test(entered);
  const expected = Buffer.from(challenge.code_hash, "hex");
  const actual = Buffer.from(hashCode(entered), "hex");

  const valid =
    validFormat &&
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual);

  if (!valid) {
    const attempts = challenge.attempts + 1;

    if (attempts >= 3) {
      await supabase
        .from("registration_challenges")
        .delete()
        .eq("telegram_id", telegramId);

      await sendMessage(
        message.chat.id,
        "Percobaan habis. Kirim /start untuk kode baru."
      );
    } else {
      await supabase
        .from("registration_challenges")
        .update({ attempts })
        .eq("telegram_id", telegramId);

      await sendMessage(
        message.chat.id,
        `Kode salah. Sisa percobaan: ${3 - attempts}.`
      );
    }

    return;
  }

  const { error: updateError } = await supabase
    .from("registration_challenges")
    .update({
      captcha_verified: true,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString()
    })
    .eq("telegram_id", telegramId);

  if (updateError) throw updateError;

  await sendMessage(
    message.chat.id,
    "CAPTCHA berhasil!\n\nLangkah berikutnya, bergabunglah ke channel resmi Apple Freelance Info. Setelah itu tekan Cek Keanggotaan.",
    joinKeyboard
  );
}

async function handleMembershipCheck(callback) {
  const telegramId = String(callback.from.id);
  const chatId = callback.message.chat.id;

  const { data: challenge, error } = await supabase
    .from("registration_challenges")
    .select("*")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (error) throw error;

  if (
    !challenge ||
    !challenge.captcha_verified ||
    Date.now() > new Date(challenge.expires_at).getTime()
  ) {
    await answerCallback(callback.id, "Sesi verifikasi berakhir. Kirim /start lagi.");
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
    await answerCallback(
      callback.id,
      "Kamu belum bergabung dengan channel."
    );

    await sendMessage(
      chatId,
      "Silakan bergabung dahulu ke channel Apple Freelance Info, lalu tekan Cek Keanggotaan.",
      joinKeyboard
    );

    return;
  }

  const { error: insertError } = await supabase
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
      { onConflict: "telegram_id" }
    );

  if (insertError) throw insertError;

  await supabase
    .from("registration_challenges")
    .delete()
    .eq("telegram_id", telegramId);

  await answerCallback(callback.id, "Keanggotaan berhasil diverifikasi!");

  await sendMessage(
    chatId,
    "Pendaftaran berhasil! Selamat datang di Apple Freelance.",
    mainMenu
  );
}

async function handleMessage(message) {
  if (!message?.from || !message?.chat) return;

  const telegramId = String(message.from.id);
  const text = String(message.text || "").trim();

  if (message.chat.type !== "private") return;
  const user = await getUser(telegramId);

  if (!user) {
    if (text === "/start") await startRegistration(message);
    else await handleCaptcha(message);
    return;
  }

  await handleMenu(message, user);
}

// ---- Task marketplace ----
const rp = (n) => "Rp" + Number(n || 0).toLocaleString("id-ID");
const button = (text, data) => ({ text, callback_data: data });

async function db(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
const notify = (...args) => sendMessage(...args).catch((e) => console.error(e.message));
const getUser = (telegramId) =>
  db(supabase.from("users").select("*").eq("telegram_id", String(telegramId)).maybeSingle());
const setSession = (id, state) =>
  db(supabase.from("af_sessions").upsert({ telegram_id: id, state }));
const clearSession = (id) =>
  db(supabase.from("af_sessions").delete().eq("telegram_id", id).select());

function dashboard(u) {
  return `APPLE FREELANCE\n\nDashboard Akun\n\nID Akun: ${u.account_id}\nSaldo: ${rp(u.balance)}\n` +
    `Level: ${u.level || "Pemula"}\nTugas Selesai: ${u.total_completed || 0}\nReferral: ${u.referral_count || 0}\n` +
    `Rating: ${Number(u.rating) ? u.rating : "Belum Memiliki Rating"}\nStatus: ${u.status || "active"}`;
}

const prompts = {
  type: "Jenis tugas? (contoh: Follow TikTok, Subscribe YouTube, Kunjungi Website)",
  quota: "Jumlah slot? (1-1000)",
  reward: "Reward per tugas dalam Rupiah? (100-1000000, angka saja)",
  link: "Link tugas? (http:// atau https://)",
  desc: "Instruksi tugas? (maks. 1000 karakter)"
};
const steps = Object.keys(prompts);

function validate(step, text) {
  if (step === "quota") return /^\d+$/.test(text) && +text >= 1 && +text <= 1000;
  if (step === "reward") return /^\d+$/.test(text) && +text >= 100 && +text <= 1000000;
  if (step === "link") {
    try { return text.length <= 500 && ["http:", "https:"].includes(new URL(text).protocol); }
    catch { return false; }
  }
  return text.length > 0 && text.length <= (step === "type" ? 60 : 1000);
}

async function handleWizard(chatId, id, text, state) {
  if (!validate(state.step, text)) return sendMessage(chatId, "Input tidak valid.\n\n" + prompts[state.step]);
  state[state.step] = text;
  const next = steps[steps.indexOf(state.step) + 1];
  state.step = next || "confirm";
  await setSession(id, state);
  if (next) return sendMessage(chatId, prompts[next]);
  return sendMessage(chatId,
    `Ringkasan Tugas\n\nJenis: ${state.type}\nSlot: ${state.quota}\nReward: ${rp(state.reward)}\n` +
    `Total anggaran: ${rp(state.quota * state.reward)}\nLink: ${state.link}\nInstruksi: ${state.desc}`,
    { inline_keyboard: [[button("Terbitkan", "publish"), button("Batal", "cancel")]] });
}

async function handlePhoto(message, user) {
  const sub = await db(supabase.from("submissions").select("*")
    .eq("worker_id", user.id).eq("status", "claimed").maybeSingle());
  if (!sub) return sendMessage(message.chat.id, "Tidak ada tugas yang menunggu bukti.");

  const photo = message.photo[message.photo.length - 1];
  const updated = await db(supabase.from("submissions").update({
    status: "pending",
    proof_file_id: photo.file_id,
    worker_message_id: message.message_id,
    delete_after: new Date(Date.now() + 6 * 3600 * 1000).toISOString()
  }).eq("id", sub.id).eq("status", "claimed").select());
  if (!updated.length) return;

  try {
    const task = await db(supabase.from("tasks").select("*").eq("id", sub.task_id).single());
    const owner = await db(supabase.from("users").select("telegram_id").eq("id", task.employer_id).single());
    const forwarded = await telegram("forwardMessage", {
      chat_id: owner.telegram_id, from_chat_id: message.chat.id, message_id: message.message_id
    });
    await sendMessage(owner.telegram_id,
      `Bukti tugas masuk\n\nTugas: ${task.title}\nPekerja: ${user.account_id}\nReward: ${rp(task.reward)}`,
      { inline_keyboard: [[button("Acc Tugas", `ok:${sub.id}`), button("Tolak", `no:${sub.id}`)]] });
    await db(supabase.from("submissions")
      .update({ employer_message_id: forwarded.result.message_id }).eq("id", sub.id));
  } catch (error) {
    await db(supabase.from("submissions").update({ status: "claimed" }).eq("id", sub.id).eq("status", "pending"));
    throw error;
  }
  return sendMessage(message.chat.id, "Bukti terkirim. Menunggu persetujuan pembuat tugas.", mainMenu);
}

async function review(chatId, telegramId, subId, approve, reason) {
  const result = await db(supabase.rpc("af_review", {
    p_sub: subId, p_reviewer: telegramId, p_approve: approve, p_reason: reason
  }));
  await notify(result.worker, approve
    ? `Tugas disetujui. ${rp(result.reward)} masuk ke saldo.`
    : `Tugas ditolak. Alasan: ${reason}`);
  return sendMessage(chatId, approve ? "Tugas disetujui." : "Penolakan disimpan.", mainMenu);
}

async function handleTaskCallback(callback) {
  await answerCallback(callback.id, "Diproses");
  const chatId = callback.message.chat.id;
  const id = String(callback.from.id);
  const user = await getUser(id);
  if (!user || user.status === "suspended") return sendMessage(chatId, "Akun tidak aktif.");
  const [action, ref] = String(callback.data).split(":");

  if (action === "cancel") {
    await clearSession(id);
    return sendMessage(chatId, "Dibatalkan.", mainMenu);
  }
  if (action === "publish") {
    const [session] = await clearSession(id); // consumed once, so no double publish
    const s = session?.state;
    if (s?.step !== "confirm") return;
    await db(supabase.rpc("af_publish", {
      p_employer: user.id, p_type: s.type, p_link: s.link, p_desc: s.desc,
      p_reward: +s.reward, p_quota: +s.quota
    }));
    return sendMessage(chatId, "Tugas diterbitkan.", mainMenu);
  }
  if (action === "view") {
    const t = await db(supabase.from("tasks").select("*").eq("id", ref).maybeSingle());
    if (!t || t.status !== "open" || t.slots_left < 1) return sendMessage(chatId, "Tugas sudah tidak tersedia.");
    return sendMessage(chatId,
      `${t.title}\nReward: ${rp(t.reward)}\nSlot: ${t.slots_left}/${t.quota}\nLink: ${t.task_link}\n\n${t.description}`,
      { inline_keyboard: [[button("Ambil Tugas", `take:${t.id}`)]] });
  }
  if (action === "take") {
    await db(supabase.rpc("af_claim", { p_task: ref, p_worker: user.id }));
    return sendMessage(chatId, "Tugas diambil. Kerjakan, lalu kirim FOTO bukti di sini.");
  }
  if (action === "ok") return review(chatId, id, ref, true, null);
  if (action === "no") {
    await setSession(id, { step: "reject", sub: ref });
    return sendMessage(chatId, "Tulis alasan penolakan:");
  }
}

async function handleMenu(message, user) {
  const chatId = message.chat.id;
  const id = String(message.from.id);
  const text = String(message.text || "").trim();
  if (user.status === "suspended") return sendMessage(chatId, "Akun kamu ditangguhkan.");
  if (message.photo) return handlePhoto(message, user);

  if (text === "/start") {
    await clearSession(id);
    return sendMessage(chatId, dashboard(user), mainMenu);
  }
  if (text === "Buat Tugas") {
    await setSession(id, { step: "type" });
    return sendMessage(chatId, prompts.type);
  }
  if (text === "Kerjakan Tugas") {
    await clearSession(id);
    const tasks = await db(supabase.from("tasks").select("id,title,reward,quota,slots_left")
      .eq("status", "open").gt("slots_left", 0).neq("employer_id", user.id)
      .order("created_at", { ascending: false }).limit(20));
    if (!tasks.length) return sendMessage(chatId, "Belum ada tugas tersedia.", mainMenu);
    return sendMessage(chatId, "Tugas tersedia:", { inline_keyboard: tasks.map((t) =>
      [button(`${t.title} • ${rp(t.reward)} • ${t.slots_left}/${t.quota}`, `view:${t.id}`)]) });
  }
  if (["Referral", "Kontak Admin", "Penarikan", "Top Up"].includes(text)) {
    await clearSession(id);
    return sendMessage(chatId, `Fitur ${text} belum aktif.`, mainMenu);
  }

  const session = await db(supabase.from("af_sessions").select("state").eq("telegram_id", id).maybeSingle());
  const state = session?.state;
  if (state?.step === "reject" && text) {
    await clearSession(id);
    return review(chatId, id, state.sub, false, text.slice(0, 500));
  }
  if (prompts[state?.step]) return handleWizard(chatId, id, text, state);
  return sendMessage(chatId, "Pilih menu Apple Freelance.", mainMenu);
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      body: "Method Not Allowed"
    };
  }

  const headers = event.headers || {};
  const secretHeader = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === "x-telegram-bot-api-secret-token"
  )?.[1];

  if (!WEBHOOK_SECRET || secretHeader !== WEBHOOK_SECRET) {
    return {
      statusCode: 401,
      body: "Unauthorized"
    };
  }

  try {
    const update = JSON.parse(event.body || "{}");

    if (update.callback_query) {
      if (update.callback_query.data === "check_membership") {
        await handleMembershipCheck(update.callback_query);
      } else {
        await handleTaskCallback(update.callback_query);
      }
    } else if (update.message) {
      await handleMessage(update.message);
    }

    return {
      statusCode: 200,
      body: "OK"
    };
  } catch (error) {
    console.error("Webhook error:", error.message);
    // P0001 = business rule message raised by our SQL functions
    const update = JSON.parse(event.body || "{}");
    const chat = update.message?.chat.id || update.callback_query?.message?.chat.id;
    if (chat) await notify(chat, error.code === "P0001" ? error.message : "Terjadi kesalahan. Coba lagi.");
    return {
      statusCode: 200,
      body: "OK"
    };
  }
};
