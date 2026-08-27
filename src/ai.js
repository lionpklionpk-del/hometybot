async function answerAiQuestion(question, context = {}) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";

  if (!apiKey) {
    const fallback = context.commands || [];
    const commandNames = fallback.length ? fallback.map((cmd) => cmd.name).join(", ") : "!help, !find, !ai";
    return {
      mode: "local",
      answer:
        `AI model chưa được cấuค่าให้ทำงานในเครื่องนี้ กรุณาเพิ่ม OPENAI_API_KEY และเปิดใช้งานโมเดล ${model}. ` +
        `จนกว่าจะเปิดใช้งาน ระบบจะยังสามารถใช้คำสั่งพื้นฐานได้ เช่น ${commandNames}.`,
    };
  }

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          {
            role: "system",
            content:
              "You are a helpful assistant for a LINE bot that manages files in Google Drive and automation tasks.",
          },
          {
            role: "user",
            content: question,
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI API Error: ${response.status}`);
    }

    const payload = await response.json();
    const answer = payload.choices?.[0]?.message?.content?.trim();
    return {
      mode: "openai",
      answer: answer || "ระบบตอบกลับ AI ว่างเปล่า กรุณาลองใหม่อีกครั้ง",
    };
  } catch (error) {
    return {
      mode: "local",
      answer: `ระบบ AI ไม่สามารถประมวลผลได้ชั่วคราว: ${error.message}. ใช้คำสั่งพื้นฐานแทนได้ เช่น !help หรือ !find <คำค้น>`,
    };
  }
}

module.exports = { answerAiQuestion };
