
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
      }
    } else if (update.message) {
      await handleMessage(update.message);
    }

    return {
      statusCode: 200,
      body: "OK"
    };
  } catch (error) {
    console.error("Webhook error:", error);
    return {
      statusCode: 200,
      body: "OK"
    };
  }
};
