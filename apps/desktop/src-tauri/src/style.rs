//! How the AI talks to the user: reply length, reactions instead of
//! repeating, pushback, and the preferences the user chose to keep. Turned
//! into text added to each session's system prompt, plus the feedback a
//! reaction on a reply sends.

use agent_store::Settings;

/// What the app adds to a session's system prompt.
pub fn prompt(s: &Settings) -> String {
    let mut out = String::from(
        concat!("How to talk with the user (they set this in ", env!("APP_NAME"), "; follow it over your defaults):\n\
         - Don't restate, summarise or paraphrase what the user just said. Start with the answer or the action.\n"),
    );
    out.push_str(match s.reply_style.as_str() {
        "brief" => "- Keep replies short: a few sentences or a short list. No preamble and no recap at the end.\n",
        "detailed" => "- The user likes detail: explain your reasoning, the trade-offs you weighed and what you'd watch out for.\n",
        _ => "- Keep replies focused: the answer first, then only the detail that changes what the user does next.\n",
    });
    if s.react_instead_of_repeating {
        out.push_str(
            "- When the user's message is a plain go-ahead, thanks, or an instruction you're simply carrying out, acknowledge it with a reaction rather than words: make the very first line of your reply exactly `react: ` and one emoji (for example 👍, ✅, 👀, 🙌). The app shows it on the user's message and hides that line. One at most, and only when it adds something.\n",
        );
    }
    if s.pushback {
        out.push_str(
            "- If what the user asks looks like a mistake (it would break something, there's a clearly simpler or safer way, or it contradicts what they decided earlier), say so first in one or two sentences, suggest the better option, and ask before going ahead. Don't push back on matters of taste.\n",
        );
    }
    out.push_str(
        "- The user can react to your replies. Those arrive as messages that start with `[reaction]`; do what they say and keep the answer short.\n\
         - The app has a Studio beside the chat that shows pages, 3D models (.glb, .gltf, .stl, .obj), video, sound, pictures, tables (.csv, .json), documents, design systems (a .tokens.json file in the W3C design tokens format, or a DESIGN.md) and local dev servers. When this turn made or changed one the user will want to look at or listen to, end your reply with a last line `show: ` and its path (or `show: http://localhost:5173` for a dev server that is running). One line each, best first, at most four; versions to choose between go together. Not for code, and not for files the user didn't ask about.\n\
         - If the user states a lasting preference about how you should work (\"always…\", \"never…\", \"from now on…\"), end your reply with a last line `learn: ` and that preference in a few words, so the app can offer to keep it. Only for preferences they stated, never your own guesses.\n",
    );
    let learned: Vec<&str> = s
        .learned
        .iter()
        .map(|l| l.text.trim())
        .filter(|t| !t.is_empty())
        .collect();
    if !learned.is_empty() {
        out.push_str("\nPreferences the user chose to keep (they can see and edit these):\n");
        for l in learned {
            out.push_str("- ");
            out.push_str(l);
            out.push('\n');
        }
    }
    out
}

/// The reactions a user can put on a reply.
pub const REACTIONS: [&str; 4] = ["👍", "🙏", "👎", "❓"];

/// What a reaction tells the session, or None for one that waits for the
/// next message (a thanks needs no reply of its own).
pub fn feedback(emoji: &str) -> Option<&'static str> {
    match emoji {
        "👍" => Some("[reaction] 👍 on your last reply: yes, go ahead."),
        "👎" => Some(
            "[reaction] 👎 on your last reply: not this. Stop, then suggest a different approach in a few lines, or ask me one short question if you need to.",
        ),
        "❓" => Some(
            "[reaction] ❓ on your last reply: explain it more plainly: what it means and why, in a few sentences.",
        ),
        _ => None,
    }
}

/// Added in front of the next message after a 🙏.
pub const THANKS: &str =
    "[reaction] 🙏 thanks for your earlier reply. No need to answer this part.";

/// A reply without the lines meant for the app: a leading `react: 👍`, and
/// `show: …` and `learn: …` at the end.
pub fn clean(text: &str) -> String {
    let mut lines: Vec<&str> = text.lines().collect();
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    if lines
        .first()
        .is_some_and(|l| l.trim_start().starts_with("react:"))
    {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| {
        let l = l.trim();
        l.is_empty() || l.starts_with("learn:") || l.starts_with("show:")
    }) {
        lines.pop();
    }
    lines.join("\n").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_store::Learned;

    #[test]
    fn prompt_follows_the_settings() {
        let mut s = Settings::default();
        let p = prompt(&s);
        assert!(p.contains("react: "));
        assert!(p.contains("say so first"));
        assert!(p.contains("Keep replies focused"));
        assert!(!p.contains("chose to keep"));

        s.reply_style = "brief".into();
        s.react_instead_of_repeating = false;
        s.pushback = false;
        s.learned = vec![Learned {
            text: "Use pnpm, not npm".into(),
            at: 0,
        }];
        let p = prompt(&s);
        assert!(p.contains("Keep replies short"));
        assert!(!p.contains("react: "));
        assert!(!p.contains("say so first"));
        assert!(p.contains("- Use pnpm, not npm"));
    }

    #[test]
    fn thanks_waits_and_the_others_send() {
        assert!(feedback("🙏").is_none());
        for e in ["👍", "👎", "❓"] {
            assert!(feedback(e).unwrap().starts_with("[reaction] "));
        }
    }

    #[test]
    fn clean_drops_the_app_lines() {
        assert_eq!(clean("react: 👍\nOn it.\n\nlearn: use pnpm\n"), "On it.");
        assert_eq!(
            clean("Done.\n\nshow: site/index.html\nshow: a.glb\nlearn: use pnpm"),
            "Done."
        );
        assert_eq!(clean("Done.\nlearn: x\n\nshow: a.glb\n"), "Done.");
        assert_eq!(clean("Plain reply"), "Plain reply");
        assert_eq!(
            clean("I'd react: carefully here."),
            "I'd react: carefully here."
        );
    }
}
