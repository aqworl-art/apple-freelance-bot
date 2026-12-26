
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;

async function telegram(method, body) {
  const response = await fetch(
    `https://api.telegram.org/bot${BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }
  );

  if (!response.ok) {
    throw new Error("Telegram API error");
  }

  return response.json();
}

async function sendMessage(chatId, text, keyboard) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    reply_markup: keyboard
      ? { keyboard, resize_keyboard: true }
      : { remove_keyboard: true }
  });
}

const mainMenu = [
  ["Kerjakan Tugas", "Buat Tugas"],
  ["Referral", "Kontak Admin"],
  ["Penarikan", "Top Up"]
];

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
      attempts: 0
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
      "Kode kedaluwarsa. Kirim /start untuk kode baru."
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

  const { error: insertError } = await supabase
    .from("users")
    .insert({
      telegram_id: telegramId,
      username: message.from.username || null,
      full_name: [
        message.from.first_name,
        message.from.last_name
      ].filter(Boolean).join(" "),
      role: "worker"
    });

  if (insertError) throw insertError;

  await supabase
    .from("registration_challenges")
    .delete()
    .eq("telegram_id", telegramId);

  await sendMessage(
    message.chat.id,
    "Pendaftaran berhasil! Selamat datang di Apple Freelance.",
    mainMenu
  );
}

async function handleMessage(message) {
  if (!message?.from || !message?.chat) return;

  const telegramId = String(message.from.id);
  const text = String(message.text || "").trim();

  const { data: user, error } = await supabase
    .from("users")
    .select("id")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (error) throw error;

  if (text === "/start") {
    if (user) {
      await sendMessage(
        message.chat.id,
        "Selamat datang kembali di Apple Freelance!",
        mainMenu
      );
    } else {
      await startRegistration(message);
    }
    return;
  }

  if (!user) {
    await handleCaptcha(message);
    return;
  }

  const responses = {
    "Kerjakan Tugas": "Fitur Kerjakan Tugas sedang disiapkan.",
    "Buat Tugas": "Fitur Buat Tugas sedang disiapkan.",
    "Referral": "Fitur Referral sedang disiapkan.",
    "Kontak Admin": "Kontak Admin sedang disiapkan.",
    "Penarikan": "Fitur Penarikan belum aktif.",
    "Top Up": "Fitur Top Up belum aktif."
  };

  await sendMessage(
    message.chat.id,
    responses[text] || "Pilih menu Apple Freelance.",
    mainMenu
  );
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      body: "Method Not Allowed"
    };
  }

  if (
    !WEBHOOK_SECRET ||
    event.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET
  ) {
    return {
      statusCode: 401,
      body: "Unauthorized"
    };
  }

  try {
    const update = JSON.parse(event.body || "{}");

    await handleMessage(update.message);

    return {
      statusCode: 200,
      body: "OK"
    };
  } catch (error) {
    console.error("Webhook error:", error.message);

    return {
      statusCode: 200,
      body: "OK"
    };
  }
};
