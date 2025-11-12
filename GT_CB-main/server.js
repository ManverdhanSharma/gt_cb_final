// server.js
const express = require("express");
const dotenv = require("dotenv");
const fs = require("fs");
const path = require("path");
dotenv.config();

const app = express();
app.use(express.json());
app.use(express.static("public"));

const FAQ_PATH = path.join(__dirname, "faqs.json");
const LEADS_PATH = path.join(__dirname, "leads.json");

let faqs = [];
try {
  faqs = JSON.parse(fs.readFileSync(FAQ_PATH, "utf8"));
  console.log(`✅ Loaded ${faqs.length} FAQ entries from faqs.json`);
} catch (e) {
  console.warn("⚠️ faqs.json not found or invalid. Place faqs.json in project root.", e.message);
}

// Helper: normalize text -> token set
function tokenize(s) {
  return (s || "")
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

// Jaccard similarity between two token arrays
function jaccard(aTokens, bTokens) {
  const A = new Set(aTokens);
  const B = new Set(bTokens);
  const intersection = new Set([...A].filter(x => B.has(x)));
  const union = new Set([...A, ...B]);
  if (union.size === 0) return 0;
  return intersection.size / union.size;
}

// retrieve best FAQ item using Jaccard + tag matching
function retrieveBest(userText, minScore = 0.35) {
  const uTokens = tokenize(userText);
  let best = null;
  let bestScore = 0;

  for (const f of faqs) {
    const combined = (f.question + " " + (f.answer || "") + " " + (f.tags || []).join(" ")).trim();
    const fTokens = tokenize(combined);
    let score = jaccard(uTokens, fTokens);

    // small boost if user text contains any tag explicitly
    if (f.tags && f.tags.some(t => userText.toLowerCase().includes(t.toLowerCase()))) score += 0.05;

    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }

  if (best && bestScore >= minScore) {
    return { found: true, score: bestScore, faq: best };
  }
  return { found: false, score: bestScore, faq: null };
}

// Endpoint: retrieve best FAQ (used by frontend)
app.post("/api/retrieve", (req, res) => {
  const text = (req.body && req.body.text) || "";
  if (!text) return res.status(400).json({ error: "Missing 'text' in body" });

  // --- personalize "How can you help?" dynamically when faq signals DYNAMIC_RESPONSE_HOW_CAN_HELP ---
  const result = retrieveBest(text);

  // If the retrieved FAQ is a dynamic placeholder, generate a context-aware answer
  if (result && result.found && result.faq && result.faq.answer === "DYNAMIC_RESPONSE_HOW_CAN_HELP") {
    const memory = (req.body && req.body.memory) || {};
    const country = (memory.country || "").toString().trim();
    const course  = (memory.course  || "").toString().trim();

    let personalizedAnswer = "That’s a great question! 🌍 I can help you in a few ways:\n\n";

    if (country && course) {
      personalizedAnswer += `• **Help with your ${course} plans in ${country}** — from shortlisting universities to visa steps and scholarships.\n`;
    } else if (country) {
      personalizedAnswer += `• **Guide you through studying in ${country}** — applications, visas, scholarships and timelines.\n`;
    } else if (course) {
      personalizedAnswer += `• **Advise on ${course} programs** — best countries, universities and career outcomes.\n`;
    } else {
      personalizedAnswer += "• **Answer questions** on universities, courses, scholarships and visa steps for top destinations like USA, Canada, UK, Germany and more.\n";
    }

    personalizedAnswer += "\n• **Compare options** — I’ll help weigh countries and programs for your goals.\n";
    personalizedAnswer += "• **Personalized guidance** — based on your background, I can suggest next steps and a tailored plan.\n\n";
    personalizedAnswer += "For in-depth, one-on-one help, our Global Tree counselors can guide the whole process — would you like a free consultation? [SHOW_BOOKING_BUTTON]";

    // return a synthetic faq-like object so frontend treats it the same
    return res.json({
      found: true,
      score: result.score,
      faq: {
        id: result.faq.id,
        question: result.faq.question,
        answer: personalizedAnswer
      }
    });
  }

  // otherwise return the original result
  res.json(result);
});


// Endpoint: save lead to leads.json (append)
app.post("/api/lead", (req, res) => {
  try {
    const data = req.body || {};
    const now = new Date().toISOString();
    const lead = {
      id: Date.now(),
      createdAt: now,
      name: data.name || "",
      email: data.email || "",
      phone: data.phone || "",
      country: data.country || "",
      course: data.course || "",
      intake: data.intake || "",
      notes: data.notes || ""
    };

    // read existing leads (if any)
    let leads = [];
    try {
      if (fs.existsSync(LEADS_PATH)) {
        leads = JSON.parse(fs.readFileSync(LEADS_PATH, "utf8"));
      }
    } catch (e) {
      console.warn("Could not read leads.json, starting fresh.");
      leads = [];
    }

    leads.push(lead);
    fs.writeFileSync(LEADS_PATH, JSON.stringify(leads, null, 2));
    console.log("📩 Lead saved:", lead);
    res.json({ success: true, lead });
  } catch (err) {
    console.error("Error saving lead", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// existing Gemini proxy endpoint (unchanged behavior)
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL}:generateContent`;

app.post("/api/gemini", async (req, res) => {
  try {
    console.log("📤 Sending to Gemini:", JSON.stringify(req.body, null, 2));

    const response = await fetch(`${GEMINI_URL}?key=${process.env.GEMINI_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
    });

    const data = await response.json();
    console.log("📥 Gemini raw response:", JSON.stringify(data, null, 2));

    if (data.error) {
      console.error("❌ Gemini API error:", data.error);
      return res.status(500).json({ error: data.error.message });
    }

    res.json(data);
  } catch (error) {
    console.error("❌ Gemini proxy error:", error);
    res.status(500).json({ error: "Gemini request failed" });
  }
});

app.listen(process.env.PORT || 3000, () =>
  console.log(`✅ TreeBot running at http://localhost:${process.env.PORT || 3000}`)
);
