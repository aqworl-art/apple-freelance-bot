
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
    throw new Error(`Telegram API error: ${response.status}`);
  }

  return response.json();
}

async function sendMessage(chatId, text, keyboard) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    reply_markup: keyboard
      ? {
          keyboard,
          resize_keyboard: true
        }
      : { remove_keyboard: true }
  });
}

function mainMenu() {
  return [
    ["Kerjakan Tugas", "Buat Tugas"],
    ["Referral", "Kontak Admin"],
    ["Penarikan", "Top Up"]
  ];
}

function hashCode(code) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

async function startRegistration(message) {
  const telegramId = String(message.from.id);

  const code = crypto
    .randomInt(0, 1000000)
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
    `Verifikasi pendaftaran Apple Freelance\n\nKode CAPTCHA lu: ${code}\n\nMasukkan kode ini dalam 2 menit. Maksimal 3 percobaan.`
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

  if (!challenge) return false;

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

    return true;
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

    return true;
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
    "Pendaftaran berhasil. Selamat datang di Apple Freelance!",
    mainMenu()
  );

  return true;
}

async function handleMessage(message) {
  if (!message || !message.from || !message.chat) return;

  const telegramId = String(message.from.id);
  const text = String(message.text || "").trim();

  if (text === "/start") {
    const { data: user, error } = await supabase
      .from("users")
      .select("id")
      .eq("telegram_id", telegramId)
      .maybeSingle();

    if (error) throw error;

    if (user) {
      await sendMessage(
        message.chat.id,
        "Selamat datang kembali di Apple Freelance!",
        mainMenu()
      );
    } else {
      await startRegistration(message);
    }

    return;
  }

  const { data: user, error } = await supabase
    .from("users")
    .select("id")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (error) throw error;

  if (!user) {
    await handleCaptcha(message);
    return;
  }

  const menuMessages = {
    "Kerjakan Tugas": "Fitur Kerjakan Tugas sedang disiapkan.",
    "Buat Tugas": "Fitur Buat Tugas sedang disiapkan.",
    "Referral": "Fitur Referral sedang disiapkan.",
    "Kontak Admin": "Kontak Admin sedang disiapkan.",
    "Penarikan": "Fitur Penarikan belum aktif.",
    "Top Up": "Fitur Top Up belum aktif."
  };

  await sendMessage(
    message.chat.id,
    menuMessages[text] || "Pilih menu Apple Freelance yang tersedia.",
    mainMenu()
  );
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).send("Method Not Allowed");
  }

  if (
    !WEBHOOK_SECRET ||
    req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET
  ) {
    return res.status(401).send("Unauthorized");
  }

  try {
    await handleMessage(req.body.message);
    return res.status(200).send("OK");
  } catch (error) {
    console.error("Webhook error:", error.message);
    return res.status(200).send("OK");
  }
};
