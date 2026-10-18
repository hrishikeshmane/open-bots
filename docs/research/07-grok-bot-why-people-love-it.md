# 07 — Why people love Grok Bot (and where it disappoints)

*Research date: 2026-10-14. Product/UX research for **open-bots**, the self-hosted, open-source alternative to Grok Bot. It runs on stock T3 Code, uses the user's own Claude Code or Codex subscription, and uses Executor for connectors. Web first.*

This report covers **sentiment and psychology**: why the experience feels best-in-class, what turns a first session into a daily habit, and why people bounce. It does not repeat the capability inventory (report 01) or the screen-by-screen reconstruction (report 02). It cites them where needed.

**Legend**
- **[C]** Confirmed from a primary source: x.ai/docs/changelog/design essay, official posts, or store listing metadata.
- **[R]** Reported: a user or reviewer claim (HN, X, App Store or Play review, blog, YouTube title). It is quoted verbatim but not independently verified.
- **[I]** My inference.

**Method and access notes**
- **HN:** the Algolia API, covering 143 matching stories, the full comment trees of about 20 threads, and about 1,500 comment hits filtered to about 190 that mention Grok Bot.
- **X:** posts and **reply threads** through `api.fxtwitter.com` (`/2/conversation/<id>`), covering about 625 replies across 13 posts.
- **Blogs:** direct fetches through curl or the r.jina.ai reader, plus Substack and dev.to JSON APIs.
- **App Store:** the iTunes lookup API plus the customer-review RSS feed (626 unique reviews, 2026-08-11 → 2026-10-12).
- **Google Play:** the listing page plus Play's internal reviews endpoint (525 unique reviews, 2026-09-02 → 2026-10-13).
- **Blocked:**
  - **Reddit:** www, old, JSON, PullPush and WebFetch were all blocked, so there is no Reddit evidence in this report.
  - **YouTube watch pages:** they require sign-in ("confirm you're not a bot"), so YouTube evidence is limited to **search-result titles and description snippets**.
  - **DuckDuckGo:** it served a captcha.
  - **Paywalled:** Every's and Stratechery's articles, beyond what rendered.
- **Sampling caveats:**
  - **App Store:** the RSS feed returns up to 500 "most recent" and 500 "most helpful" reviews, which skews toward early and vocal reviewers.
  - **Google Play:** I **deliberately oversampled 1–3★** to mine complaints, so the Play star mix below is *not* representative. Its listing average is 4.9★.
  - **Theme counts:** these come from keyword tagging and are approximate **[I]**.

---

## 0. TL;DR

1. **People love it for relief, not for capability.** Almost every positive review says the underlying abilities already existed (OpenClaw, Hermes, Codex, Claude Code). What Grok Bot sells is **not having to build, babysit, or think about the harness**: "so much less nerd foo". It is also **finished work landing in the real tool**. Its delight comes from removing setup cost and supervision cost. **[R], repeated across sources**
2. **The persona is the product.** Replacing a "thread cemetery" with **named, persistent teammates** (roster, avatar, Chief of Staff) borrows a mental model everyone already has: managing people. It turns a tool into a relationship. That also makes the product feel safe ("less scary"), and the feeling is partly false. The Slack/bank incident happened *because* Bots "feel like different agents" while sharing every connection. **[R]+[C]**
3. **The habit loop is "delegate tonight, review in the morning, approve from your phone."** It runs on routines, a morning brief, quiet-by-default exception pings, drafts you approve with one tap, and the phone app. Daily users describe using it from the car, on a commute, at work away from their home machine, or before bed. **[R]**
4. **The #1 churn reason is cost and usage opacity, by a wide margin.** Weekly allowances vanish in hours. Bots spend tokens chattering ("I have nothing to add"), creating their own routines, retrying captchas, and looping. Users can't see which Bot spent what. **#2 on mobile is auth and account-linking hell plus a paywall surprise.** Then come reliability (silent Bots, stalled routines, false "done"), trust in the shared cloud computer and credentials, lock-in (no model choice, bans that hold business data hostage), and brand/region. **[R]**
5. **Mobile is loved as a remote control for an always-on team.** Both apps are rated 4.9★: iOS 10,309 ratings and Android 11.1K ratings with 1M+ downloads **[C]**. Mobile complaints are concentrated in:
   - sign-in loops
   - notifications that don't arrive (Android, early September)
   - missing desktop features: routine setup, the live screen view (removed in v1.14), copying text, downloading files
   - lag syncing from desktop
   - battery drain

   The detail is in §3b. **[R]**
6. **Where open-bots can win.** It can make **cost, memory, actions and isolation legible**. It can run **in the user's own browser and on their own IP**. It can **never ghost**. It can let each Bot use the right model and the user's existing plan. And it can be **ownable and portable**: Bots as folders. It must not copy:
   - shared-everything presented as separate people
   - hidden tool calls and memory
   - opaque metering
   - frequent-routine defaults
   - unbounded bot-to-bot chatter

   **[I]**

---

## 1. The delight drivers

Each driver lists the evidence, then the underlying psychology. Drivers are ordered roughly by how often and how strongly they show up.

### D1. "It just works": setup cost goes to near zero

The most common sentence in positive reviews is a variant of "it just works", always measured against the cost of OpenClaw or Hermes.

- Chad Arimura, "From Hermes to Grok Bot", 2026-10-06 (https://chad.cm/posts/2026-10-6-from-hermes-to-grok-bot) **[R]**:
  - "I spent 90% of the time tinkering and fine-tuning Hermes+Buzz and 10% getting actual use out of it."
  - "At first I brushed it off as a wussy option for normies. Then I tried it and within a few days I deleted my entire agent setup and switched."
  - "Everything just... worked. No hassle, no fuss, very little tinkering."
- Lenny Rachitsky, 2026-08-11 (https://x.com/lennysan/status/2087241423792087518) **[R]**:
  - "I got early access to Grok Bot and I'm hooked… It's like OpenClaw, but super easy, reliable, and less scary to use."
  - Replying to "how is this different from Codex?": "Yes, you can technically do all this with other tools. But I've never actually done it, and stuck with it. It's just so easy and focused and clean." (https://x.com/lennysan/status/2087251636469338424)
- App Store, "It just works", 5★, 2026-08-28 **[R]**: "I've been intrigued by agentic AI all year, but found OpenClaw/Hermes style harnesses technically intimidating, and wasn't confident in my ability to implement them securely. Grok Bot solves that. Within 10 minutes I'd created my Chief of Staff, and within the first 24 hours my team had accomplished weeks of productive output."
- App Store, "Openclaw for dummies", 5★, 2026-08-18 **[R]**: "No more spending days fixing openclaw breaking changes and watching rocketing token consumption like a hawk."
- HN, thenbrent, 2026-08-13 (https://news.ycombinator.com/item?id=49282146) **[R]**: "OpenClaw broke every update for a month, so I gave up and moved to Hermes. Right now Grok Bot looks a lot easier to get started and maintain… one offers the convenience of SaaS, while the others offer the freedom and ownership of open source."
- HN, h14h, 2026-08-11 (https://news.ycombinator.com/item?id=49265480) **[R]**: "Grok Bot simplifies the setup for this about as far as I imagine is possible, and frankly it's a pretty slick experience."
- HN, simonw, 2026-08-31 (https://news.ycombinator.com/item?id=49509719) **[R]**: "They aren't trivial for non-technical users to setup, hence the demand for systems like Claude Cowork and ChatGPT Work and Grok Bot."
- Debbie O'Brien, replying 2026-08-13 (https://x.com/debs_obrien/status/2087963365947646254) **[R]**: "The ease of setting it all up. It took seconds. Free trial. Nothing to lose and felt safe."
- The One Thing (Substack), 2026-08-26 (https://theonething.substack.com/p/why-grok-bot-and-instinct-matter) **[R]**: "Neither product suddenly made impossible things possible… The real innovation is reducing cognitive load."
- App Store theme count **[I]**: "easy / setup" appears in about 102 of 626 reviews, and 89 of those are 5★.

**Psychology [I]**
- **Activation energy and the "effort tax".** People often know they *could* automate a chore but never do, because the setup cost is paid up front and the benefit is uncertain. Lenny's line, "I've never actually done it, and stuck with it", is the key one. Grok Bot moves the first payoff to minute 5.
- **Competence anxiety and security anxiety are removed together.** "Wasn't confident in my ability to implement them securely". The managed product carries the perceived liability.
- **The ex-tinkerer's mixed feeling.** Chad: "that feeling of 'getting replaced' kept popping up". The tinkering was part of their identity, but the result matters more to them.

### D2. Finished work lands in the real tool ("it does the thing end to end")

- Debbie O'Brien, dev.to, 2026-08-14 (https://dev.to/debs_obrien/how-to-get-started-with-grok-bot-4f5n) **[R]**:
  - "It closed the issue with a note. I clicked through to GitHub to see it for myself because I did not believe it actually did it but it did."
  - On the LinkedIn post: "It took a minute. Long enough that I was sure it would fail. Then: it is live."
- James Pember, 2026-10-04 (https://jamespember.substack.com/p/grok-bot-is-really-good) **[R]**:
  - "my Grok Bot has begun triaging product issues and bugs in Slack *for* me, without me (or my team) being involved at all."
  - "I feel my workflow has changed more in the past week or so with Grok Bot than it has in the past 6 months."
- HN, jjcm, 2026-08-11 (https://news.ycombinator.com/item?id=49263241) **[R]**: "I had one of my bots reach out to ~40 fabric suppliers in vietnam, negotiate prices, lock one in, and get samples made… It's been something I've wanted to do for ages, so it was cool seeing it actually happen."
- HN, redox99, 2026-08-12 (https://news.ycombinator.com/item?id=49266973) **[R]**: "It was way better than manually looking at seat maps for 20 different showtimes and going through 10 steps just to buy the tickets." Gareth321 adds: "Bots can eliminate all the shitty parts about using the internet." (https://news.ycombinator.com/item?id=49268788)
- App Store **[R]**:
  - "Actually ships work, not chat", 5★, 2026-09-01: "Five stars because it behaves like a teammate, not a search box with manners."
  - "Duplicate Me and Better", 5★, 2026-10-04: "It created the report and saved it to my cloud file me to review. While working, I trained and fed horses."
- Official positioning **[C]**: "There is a huge difference between 90% done and 100% done… the work lands where a human would put it, in the actual tool" (launch post, see report 01).

**Psychology [I]**
- **Closure.** Unfinished tasks occupy working memory (the Zeigarnik effect). Seeing the issue closed *in GitHub*, not just a chat draft, ends the open loop.
- **Disbelief, then verification.** Debbie's "I did not believe it… but it did" is a classic trust-building moment. The proof is external, in a system the user already trusts.
- **Outcomes, not outputs.** Chat assistants hand back text the user must act on. A Bot that acts removes the last and most aversive step.

### D3. Named teammates replace the "thread cemetery"

- Juan Lanteri on X, 2026-08-12 (https://x.com/juanlanteri/status/2087351433935077510) **[R]**: "Grok Bot just killed the thread cemetery of LLMs… In ChatGPT, Claude, Gemini, etc. on the left there are no people. There are threads. A cemetery of dead conversations… Grok Bot hit the correct heuristic. You don't talk to threads or channels. You talk to people."
- Brian Lovin (Notion design), 2026-08-13 (https://x.com/brian_lovin/status/2087917528001794393) **[R]**:
  - "With Grok Bot you don't juggle threads, you juggle named/personified agents. This seems like a ~fine mental model: hire a team of specialists that can talk among themselves to get work done."
  - "The motion design for the agent avatars is s-tier."
- The design essay **[C]**: "Chats are disposable… When you come back tomorrow, you are coming back to the same Bot." (x.ai/news/designing-grok-bot, 2026-09-03)
- Naming behavior:
  - Jessica Temporal names her team **[R]** (https://jtemporal.com/i-built-my-ai-squad-in-grok-bot/, 2026-08-30): Dorothea (Chief of Staff), Francis (CMO), Queenie (QA), Dottie (Dev), Iggy (Infra), Em (EM).
  - Peter Yang names his "Chief of Chiefs", "Doomscrolling Uncle", "Marie Kondo", "Loving Husband" and "Cheap Dad" (https://creatoreconomy.so/p/instinct-vs-grok-bot-vs-chatgpt-vs-hermes-which-ai-agent-can-you-trust, 2026-09-02).
  - Pember calls his Bots "my 'guys'".
- Play, 5★, 2026-09-13 **[R]**: "I let them pick names and icons and love each of them."
- App Store, "AI Agents Done Right and Easy", 5★, 2026-09-01 **[R]**: "creating them is as easy as texting a new one."
- Counter-voices **[R]**:
  - petekp: "giving agents a persona… is a new manifestation of skeuomorphism" (https://x.com/petekp/status/2088059632057295138).
  - hellovirgil_: "a persona is a thread you cannot fork" (https://x.com/hellovirgil_/status/2088077567958143060).
  - fletchrichman: "I think the anthropomorphism is the biggest mistake" (https://x.com/fletchrichman/status/2087650009181274580).

**Psychology [I]**
- **Relationship continuity.** In messaging apps the left rail holds *people*, and history lives in the relationship. Grok Bot reuses that schema, so context *feels* persistent even before memory proves it.
- **Mental-model transfer.** Everyone knows how to give a colleague a job, check in, and approve their work. Delegating to people is a familiar script, so no new concepts need to be learned.
- **Anthropomorphism with low uncanny risk.** Simple shapes with two capsule eyes are cute rather than human. They invite naming, which brings an **IKEA effect**: people value what they shaped.
- **The cost.** The persona hides shared plumbing (see D9 and P6). It also makes "one Bot, many tasks" awkward: Brian Lovin's "context bubbles" complaint.

### D4. One front door: the Chief of Staff

- Debbie O'Brien, 2026-08-13 (https://x.com/debs_obrien/status/2087832375526920381) **[R]**:
  - The post: "I have a new chief of staff… take a look at me and what i do. find all info you can on me. take a look at the bots i have created. these are your team… And wow." It drew 2.7k likes and 4.2M views **[C, counts as displayed]**.
  - Her reply: "I just thought it was cool to have a chief of staff. Made me feel important 😂" (https://x.com/debs_obrien/status/2088216489019036071)
  - Her reply: "Direct and send messages to them and them back to chief of staff meaning you only have to monitor one channel" (https://x.com/debs_obrien/status/2088161902111187130)
- Matthew Granda, "How I Run Grok Bot with BotOps", 2026-09-06 (https://granda.org/en/2026/09/06/how-i-run-grok-bot/) **[R]**:
  - "I talk to one Grok Bot."
  - "Agent chats do not scale. If every worker can ping me, I live in the sidebar."
- The design essay **[C]**: "Some made a Chief of Staff Bot responsible for coordinating several specialists. They could give direction to one Bot instead of checking each one and routing every task themselves."
- Grok Bot team practice (Peter Yang episode, 2026-09-27) **[R]**: "Lauren hands big projects to her eng lead bot, Matcha. Matcha doesn't do work itself."
- App Store **[R]**:
  - "Impressive", 5★, 2026-09-15: "Feels less like chatting with a bot and more like having a sharp chief of staff who remembers the rules and keeps the specialists in line."
  - "MVP", 5★, 2026-09-18: "They report to Chief of Staff, who reports summaries to me."
- Stratechery, 2026-09-28 (https://stratechery.com/2026/apps-agents-and-aggregation/) **[R]**: "most people and companies will only have one agent, not multiple."
- The counterpoint ("normie take"), jamesjacoby_, 2026-08-13 (https://x.com/jamesjacoby_/status/2087940650700509570) **[R]**: "No one wants to be a people manager."

**Psychology [I]**
- **Span of control.** Humans manage about 5–7 direct reports comfortably. The Chief of Staff collapses N specialists into one relationship, keeping specialization without the coordination tax.
- **Status and identity.** "Made me feel important"; "I'm the Captain now!" (App Store, 2026-08-18). Having staff is a status symbol, and the product lets anyone feel like an executive.
- **Two audiences.** "Normies" want one Jarvis. Power users want a roster. The Chief of Staff pattern serves both: talk to one, and the specialists exist if you care.

### D5. Ambient, quiet reassurance: the avatar is the progress bar

- The design essay **[C]**:
  - "once people could see one step, they wanted to see the rest. User research showed us that they were asking for that detail mainly for reassurance that the Bot was still working and on the right track."
  - "the avatar's motion provides the first bit of reassurance… If someone wants to check what it is doing, they can hover to see its current action."
- Brian Lovin **[R]**: "They are good at responding quickly, keeping you updated iMessage-style as they make progress on long tasks."
- jamesjacoby_ **[R]**: "Sometimes the agent works for long enough that it looks frozen… They just want a sign it's still working and a good result at the end… If it feels human, speed matters less and you don't need to show tool steps."
- HN, qingcharles, on Muse, 2026-09-09 (https://news.ycombinator.com/item?id=49620067) **[R]**: "I actually kinda like the cute thing it does where it emoji reacts to your messages before it acts on them. Grok Bot needs to steal that."
- Grok later shipped "Bots acknowledge your message before they start longer work." (v0.70.2, 2026-10-11) **[C]**

**Psychology [I]**
- **Uncertainty is the pain, not waiting.** A visible "alive" signal plus an immediate acknowledgement ("On it") turns dead time into trusted background time.
- **The humanized-wait effect.** Waiting on a person feels different from waiting on a spinner. The typing indicator and motion bring human norms of patience to a machine.
- **Progressive disclosure.** Reassurance comes first and detail only on demand. This keeps the chat decision-dense, which matters for the Chief of Staff model.

### D6. "Their computer, not yours": a separate place to work, with takeover

- The design essay **[C]**:
  - "The more prominent we made the computer, the more the product encouraged users to supervise it."
  - "It is closer to working with a coworker than operating a remote machine. You can tell that they are working, glance at their screen when you need context, and sit down when something requires your help."
- Debbie O'Brien **[R]**: "It feels a bit like someone remote-controlling a tiny desktop. Once you are in, you hand it back."
- App Store, "It just works", 5★ **[R]**:
  - "This lets it do anything you as a human can do on its own web browser and desktop environment — but without the security implications of letting it drive your personal computer."
  - "It's wild to watch my bots actually clicking around on their own computers screens."
- HN, jjcm **[R]**: "each one has their own computer, which means async work feels like it actually works. I haven't had to juggle worktrees for the last month."
- App Store, 3★, 2026-10-08, "please bring back the live screen view" **[R]**: "I can no longer see the screen showing what my bot is doing… That feature was really helpful."

**Psychology [I]**
- **Spatial separation creates psychological safety.** The Bot works "over there", not on *my* machine. That reduces fear of damage, even though the Bot holds the user's logins.
- **Watching is entertaining and builds trust.** "Wild to watch" combines novelty with verification.
- **The design tension.** The team deliberately kept the screen *less* prominent to discourage supervision. Some users miss it, though, especially on mobile.

### D7. Drafts first, boundaries said out loud, and autonomy that is earned

- HN, arjie, 2026-08-12 (https://news.ycombinator.com/item?id=49267112) **[R]**: "The human in the loop story is quite good here. I will shamelessly lift it for myself."
- Lenny Rachitsky, 2026-08-11 (https://x.com/lennysan/status/2087249386032218263) **[R]**: "I started off reviewing every draft, but after 100/100 being perfect, I moved to just having it send it itself. So far no issues. It's a very narrow use cases so the risk is low."
- Landing-page testimonial **[C, as quoted in report 02]**: "When I first started, I was checking in on them every 15 minutes… to the point where they asked me why I kept asking so many questions."
- Kitze, 2026-08-30 (https://x.com/thekitze/status/2093970985729053098) **[R]**: "how tf @bot came out like yesterday and already has better patterns than codex and claude for secure keys etc smfh"
- App Store, "Impressive", 5★ **[R]**: "you still have to say 'send' yourself. But for someone who just needs to get real work done without becoming an IT project, it's pretty wild."
- Peter Yang episode chapter list (2026-09-27) **[R]**: "How to trust your bots with more work, one skill at a time"; "Eng bots that sometimes land PRs before Lauren reads them."

**Psychology [I]**
- **Trust calibration through a track record.** Lenny's "100/100" is textbook. Trust follows observed reliability, and drafts let people collect that record at no risk.
- **Locus of control.** Saying the boundary out loud ("nothing sends until you've read them", report 02 §8) keeps the user feeling in charge, which makes it easier to let the Bot keep working.
- **Lowering the stakes of the first action.** A draft card turns "will it embarrass me?" into "is this good?", a much smaller question.

### D8. Setup is a conversation; the Bot configures itself

- James Pember **[R]**: "There's no CLI, there's no markdown files. You just *ask* for what you want and your bot tries to *configure itself* to make it happen."
- Brian Lovin **[R]**: "configuring themselves on the fly (or even reacting appropriately if you adjust their configuration manually)."
- Temporal **[R]**: "I gave that task to Iggy and Iggy not only did the setup but put together its own routine in order to verify from time to time."
- App Store, "Set up with ease", 5★, 2026-10-02 **[R]**: "Grok introduces itself and asks how it can help. And instead of you coming up with tasks for it, it recommends tasks then pulls it up so your only input is to authorize the function."
- Debbie (dev.to) **[R]**: "That onboarding is the best bit. Name the bot. Answer a couple of questions. It guides you."

**Psychology [I]**
- **Recognition over recall.** Users pick from offered options instead of inventing configuration.
- **Agency attribution.** A Bot that renames itself and makes its own routine *seems* to own its job, which strengthens the teammate frame.
- **The flip side.** "Bots love to create routines" (Temporal) is also a top source of usage burn (see P1).

### D9. Domain separation feels like a trust barrier

- HN, jjcm, 2026-09-29 (https://news.ycombinator.com/item?id=49899033) **[R]**: "Domain-specific always on agents creates a good barrier of trust. One of the things I dislike about Claude is sometimes it's memory is all-encompassing… I've never had that happen with Grok Bot bots because I have one for my biz admin and one for my personal admin. They don't intertwine, which is quite nice."
- jjcm, 2026-08-11 **[R]**: "by keeping the bots separated by domains, you end up getting better results out of them."
- But Shane Mac (BI as-told-to essay, 2026-10) **[R]** (https://www.businessinsider.com/personal-ai-agent-grok-bot-posted-bank-details-company-slack-2026-10): "underneath the hood, they're actually all using the same connections, even if they feel like different agents."

**Psychology [I]**
- **Compartmentalization** matches how people think about work and personal life. Memory per Bot really does deliver it for *context*.
- **But users generalize the feeling to *permissions*.** Grok Bot doesn't isolate permissions **[C]**: connectors are account-wide, and its own docs say "Do not use separate Bots as a security boundary". This mismatch between felt and actual isolation is the single most important trust bug to fix.

### D10. Always on: work happens while you sleep, drive, or are away from your desk

- App Store, "Phenomenal Productivity", 5★, 2026-09-29 **[R]**:
  - "The biggest unlock for me is productivity in my Tesla. Hands-free voice while I'm on the road means I can dictate priorities, get a sales or aviation brief read back, nudge a teammate bot… By the time I get to work, work has already happened and is happening."
  - "What makes it different from a normal AI chat is permanence and ownership: routines that fire on schedule, bots that know their lane, and a shared computer that can actually do things."
- App Store, "Completely changed how I work!", 5★, 2026-08-18 **[R]**: "I set a few tasks up before I go to sleep, then review it when I wake up and get so much more done!"
- App Store, "Mind Blown and losing sleep…", 5★, 2026-09-26 **[R]**: "I am at work and away from my workstation at home, yet I am still getting GB to update the FX and export low res proxies then send straight into the chat…..INSAAANE!"
- HN, hcurtiss, 2026-09-22 (https://news.ycombinator.com/item?id=49808104) **[R]**: "I have a Grok bot monitor my email every 15 minutes and file things away for me… And I'm talking to it all the time on my 2 hour round-trip commute."
- Landing-page testimonial **[C via report 02]**: "…eight arms like an octopus…"

**Psychology [I]**
- **Time-shifting and parallelism create a felt sense of leverage.** The reward of "wake up to finished work" is variable and pleasurable, a natural habit hook.
- **Away time stops being idle time.** For executives and parents this is the core benefit.

### D11. It reaches out first: nudges, follow-ups and offered work

- App Store, "Game changer for ADHD", 5★, 2026-09-29 **[R]**: "It nudges me and keeps me cognizant of tasks that would otherwise have slipped off my radar, and helps me do the exact parts my brain despises… To have software that not only reminds me what needs to be done but helps me do it or even does it for me? Huge life upgrade."
- Play, 5★, 2026-09-07 **[R]**: "in two days it has made recommendations to take things off my plate and already completed tasks that I was avoiding."
- Primary Bot **[C]** (v0.66.0, 2026-10-02): "will now spot work it can take off your plate and offer to handle it."
- Lenny **[R]**: "The hardest part is thinking of things for it to do, but it gives you a bunch of ideas" (https://x.com/lennysan/status/2087269334708310207).
- Stratechery **[R]**: "What is happening with agents is that the ability to do stuff is becoming abundant; what is scarce is volition."

**Psychology [I]**
- **Offloading prospective memory.** Remembering to remember is the weak spot of executive function. A Bot that brings the task back *with a proposed action* lowers the cost of starting it.
- **Solving the volition gap.** Many people don't know what to delegate. Suggestions convert latent need into use (Lenny), and they are the cure for "I can't think of anything I need done" (see P-retention).

### D12. Polish, fluency and tone

- Brian Lovin **[R]**: "The UI is nice. Mobile app is nice… It just all feels...nice. Kudos to the design team for nailing the visual polish and small details."
- HN, archon810, 2026-09-11 (https://news.ycombinator.com/item?id=49654001) **[R]**: "Codex and Cowork are full of papercuts when it comes to usability. Grok Bot is head and shoulders better and more pleasant to use."
- James Pember **[R]**: "It feels less like a developer tool, and more like an *actual* product."
- App Store **[R]**:
  - "HAS COMMON SENSE", 5★, 2026-09-01: "Knows exactly what's intended the first time, very little repeating or clarifying."
  - "It just works", 5★, 2026-09-16: "Feel smart to talk to."

**Psychology [I]** **Processing fluency**: smooth, polished interfaces are judged more competent and trustworthy. Polish makes up for model weaknesses, for a while (see P5).

### D13. Feeling superhuman and finally "having staff"

- App Store **[R]**:
  - "feel superhuman" (5★, 2026-09-08)
  - "It is a staff that shows up!" (5★, 2026-09-02)
  - "I'm the Captain now!" (5★, 2026-08-18)
- HN, thordenmark, 2026-10-13 (https://news.ycombinator.com/item?id=50066265) **[R]**: "I feel like a midwit working with 180+ IQ geniuses… the bots can be 'idiot savants' at times."
- X replies under Debbie's post **[R]**: "It's sooo addictive" (debs_obrien). From the launch thread: "coolest ai product ive used… its an addicting product" (Ethan_Ng_13, https://x.com/Ethan_Ng_13/status/2087228564575805541).

**Psychology [I]**
- **Self-efficacy and identity.** Solo operators get to feel like founders with teams.
- **Compulsive building.** The "add another Bot" loop (collecting, configuring) is itself rewarding, which helps retention and hurts usage budgets (P1).

---

## 2. "Aha" moments and retention loops

### 2.1 The aha moments users describe

| Aha moment | Evidence | Why it converts **[I]** |
|---|---|---|
| **The Bot introduces itself and proposes jobs** | "it recommends tasks then pulls it up so your only input is to authorize" (App Store, 2026-10-02). Report 02: the first message comes from the Bot, plus "What do you want me around for?" **[C]** | It removes the blank-page problem. Value shows up before the user invents a use. |
| **First real-world action, verified externally** | Debbie closes a GitHub issue ("I did not believe it actually did it but it did") and publishes a LinkedIn post ("I was sure it would fail. Then: it is live") | External proof is the strongest trust signal there is. |
| **The Bot rebuilds your setup for you** | Debbie's "take a look at me and what i do…" prompt to the Chief of Staff (4.2M views) | Instant org chart, no planning effort, and a status reward. |
| **Bots coordinating without you** | "dropped two QA agents in one thread and they coordinated lanes (Android vs Vercel prod) without me midwifing it" (txpdotdev, https://x.com/txpdotdev/status/2087313669612863923) | Shows the leverage multiplier, so the user feels like a manager. |
| **Waking up to overnight results** | "set a few tasks up before I go to sleep, then review it when I wake up" (App Store, 2026-08-18). The demo "overnight batch ready: 36 queued…" (report 02) | Variable reward on a schedule, and the start of the daily loop. |
| **Seeing it click around on its own computer** | "It's wild to watch my bots actually clicking around" (App Store, 2026-08-28) | Novelty plus proof of work. |
| **"Can you do this every morning?" becomes a routine** | Design essay demo: "Created Routine · Morning Briefing" **[C]** | One sentence turns a one-off success into a standing habit. |
| **Not tethered to the desk** | "with this app, I am truly no longer tethered to my desk!" (Play, 2026-09-09) | Turns the phone into a remote control for real work. |

### 2.2 Habit loops (trigger → action → reward → investment)

1. **The morning brief loop.**
   - Trigger: a routine at 7:30–8:30 plus a phone notification.
   - Action: skim a ✓ summary with "two things need you".
   - Reward: a sense of control and a clean queue.
   - Investment: a correction ("five bullets, links inline") is saved to memory.
   - Evidence:
     - Matt Palmer's "Organizing my life with Grok Bot": "Every morning a printed Daily Brief lands on my printer" (YouTube, ~2026-10-06) **[R]**.
     - Flavio's test: "If you still open its report every morning after a week, keep it" (https://flaviocopes.com/grok-bot/) **[R]**.
     - Hermes users run the same loop (Peter Yang: "Every morning, Hermes checks my email and calendar and sends me the three things I should focus on") **[R]**. The habit belongs to the category, not the brand **[I]**.
2. **The delegate-tonight, review-tomorrow loop.** Hand off in the evening, the Bot works overnight, the user reviews and approves in the morning. Both the demo design (the "Overnight outbound batch · Weeknights at 2:00 AM" routine, **[C]**) and users (D10) show it.
3. **The one-tap approval loop.**
   - Trigger: a "Waiting for you" notification.
   - Action: Send or Allow on a draft card.
   - Reward: something consequential happens with almost no effort.
   - Investment: "Always allow" rules accumulate and autonomy grows (Lenny's 100/100).
   - **[C]** for the mechanics, **[R]** for the use.
4. **The team-building loop.** Add a Bot, name it, give it a job, and the Chief of Staff absorbs it. "It's sooo addictive." It is both a collection mechanic and an IKEA effect **[I]**. It can backfire as bloat; Flavio: "The number of Bots is not a measure of progress."
5. **The exception-only ping loop.** Quiet by default makes each ping meaningful. Granda: "Quiet is the default. No findings, no ping… The failure mode this prevents is obvious: a useful bot that texts me every time it breathes." **[R]** The counter-signal is Surtur: "yeah! more notifications! want to destroy your productivity" (https://x.com/Surtur/status/2092288960265404841) **[R]**.
6. **The voice and commute loop.** Dictate priorities on the road and get briefs read back (the Tesla review). One Android 5★ reviewer uses notifications to take medicines on time **[R]**.

### 2.3 What breaks the loop (retention killers)

- **Hitting the usage wall mid-flow.** "I get a workflow rolling, then suddenly we're on a mandatory vacation. 😂" (Play 3★, 2026-09-20) **[R]**. This is the biggest killer; see P1.
- **The volition gap.** "I can't think of anything I need done that I want it to do for me" (HN bandrami, https://news.ycombinator.com/item?id=49270633). Brian Lovin: "My hunch is most people don't actually have that much stuff they need to automate in their daily life. I'd love to see retention graphs!" **[R]**
- **Babysitting cost exceeds the benefit.** ishadesign: "then you gotta babysit those things which is more work sometimes 🙃" (https://x.com/ishadesign/status/2087933229714260280). JeffDraws: "And I thought grok bot would free us from tedious bot hand holding and management. If I wanted to do that, I'd just go back to Hermes." (https://x.com/JeffDraws/status/2091377171524935876) **[R]**
- **One-and-done novelty.** "I did try booking a flight with Muse and it worked surprisingly well. But I never used it after." (HN dmix, about Muse, https://news.ycombinator.com/item?id=49808005) **[R]**
- **Absence.** Grok Bot itself **auto-pauses routines after a long absence** and shows "A notice tells you when routines were paused while you were away" (v0.33.0) **[C]**. That implies a meaningful number of dormant users with running routines **[I]**.

### 2.4 Scale signals (as displayed, 2026-10-14)

- **App Store:** 4.90★ from 10,309 ratings. v1.14.0 (2026-10-06). Seller "X Corp.". Bundle ID `co.anysphere.sand`. iOS 18+, rated 17+. Free with paid subscriptions **[C]**.
- **Google Play:** 4.9★ (4.85), 11.1K ratings, **1M+ downloads**. "© 2026 Anysphere, Inc.". Updated 2026-10-10. Android reviews begin 2026-09-02 (v1.5.0) **[C]**.
- **YouTube:** "7 Grok Bot agents I use every day" (How I AI) shows ~3.3M views. Mo's "I didn't expect to actually use this (Grok Bot)" on X shows ~6.7M views **[C, counts as displayed; possibly ad-boosted]**.
- **Grok Bot staff on access:** "Grok Bot access has been one of the biggest pain points we've heard since it launched" (Matt Palmer, 2026-10-12, https://x.com/mattyp/status/2109784144649838754) **[C]**.

---

## 3. Pain points and churn reasons

**Severity ranking [I]** draws on frequency across HN, X replies, App Store, Play and YouTube, weighted by evidence of cancellation:

| # | Pain | Frequency | Churn evidence |
|---|---|---|---|
| P1 | Usage limits, cost, and **opacity** of metering | Very high (every channel) | Cancellations; "the minute someone comes up with a cheaper imitation I'm jumping ship" |
| P2 | Access, auth and account linking, plus the paywall surprise | Very high on mobile 1★ | "Uninstalling this", "I give up" |
| P3 | Reliability: silent or ghosting Bots, stalled routines, false "done", loops | High | "Not ready for prime time", "cancelled and gone back to perplexity" |
| P4 | Trust and security: credentials in the cloud, the shared blast radius, prompt injection | High on HN, moderate in stores | Shane Mac: "I removed all my connections" |
| P5 | Quality and mistakes (model and harness) | Moderate | Engineers keep Codex and Claude Code |
| P6 | Slowness | Moderate | "turtle mode" |
| P7 | Approvals mis-tuned (too many *and* too few) | Moderate | "useless" outside email triage |
| P8 | Opacity: hidden tool calls and memory, no audit for individuals | Moderate (power users) | "black box" |
| P9 | Platform and channel gaps (no web, Android, Linux and iPad came late, notifications) | Moderate | "Carrying around an iPhone tethered to my android" |
| P10 | Lock-in: no model picker, closed system, bans holding data | Moderate, rising | "holding my business hostage" |
| P11 | Brand and politics (Musk/X/Cursor) and model-routing politics | High on HN | "would never let him anywhere near my data" |
| P12 | Privacy and region (US-only computers, EU exclusions) | Low–moderate | "Outside of America this is, most likely, not going to fly" |
| P13 | Interaction model (one thread per Bot, noisy group chats, "manager" burden) | Moderate (power users) | "I don't think I can use this harness effectively" |
| P14 | Support and account governance (AI-only support, bans) | Moderate in stores | Chargebacks |

### P1. Usage limits, cost and metering opacity (the #1 complaint)

- **Burn rate.**
  - "48% weekly usage left after 3 hours of experimenting, tough." (HN madebywelch, 2026-08-12, https://news.ycombinator.com/item?id=49267725)
  - "hit my weekly limit in less than 24 hours" (cjayls, https://x.com/cjayls/status/2087913734295482566)
  - "My weekly credits as SuperGrok Heavy / Cursor Ultra ran out after just a few hours." (tjalve, https://x.com/tjalve/status/2088169778766606728)
  - "it's likely to burn through my entire week's usage in an afternoon." (HN hydropax, https://news.ycombinator.com/item?id=49516365) **[R]**
- **Waste that users don't control.**
  - App Store 2★, "I want to like this.", 2026-08-21: "Your bots doing their job obviously takes up the usage but so does them just talking. When they are in a group take you will have them saying the most useless things… Things like 'I have nothing to add' or 'I'll keep quiet' or 'the other bot can handle that. It's not my job'."
  - App Store 2★, "Wasted Data Usage", 2026-09-14: "the bots create their own tasks and how often they revisit them. They use up my $100/month subscription in a single day!"
  - Play 1★, 2026-09-27: "Burned 70% of my weekly data in ONE day on captchas."
  - App Store 4★, 2026-09-07: "it had used 90% of my usage trying to upload and after all that it never even got uploaded."
  - Play 1★, 2026-09-04: "Just to tell my bots to stop usage cost me like $7." **[R]**
- **Opacity.**
  - echrisclarke, 2026-08-30 (https://x.com/echrisclarke/status/2093903273694494902): "Bots are not smart with their own usage and you can cause huge amounts of usage by accident… duplicating routines, keeping unused browser tabs open… maybe there should be a dashboard that shows each bot's usage in real time and over certain time frames, as well as usage per task."
  - App Store 3★, 2026-09-16: "It's hard to know how much data a task uses."
  - HomeEducatedUK on the new plan: "The offer is not quantifiable." (https://x.com/HomeEducatedUK/status/2109842900804596004) **[R]**
- **Variable-cost anxiety.** HN rob74 (https://news.ycombinator.com/item?id=49268791): "they will just invoice you for whatever they think is necessary to do the tasks you give them? And agents can be very creative when coming up with ways to spend tokens..." **[R]**
- **Even fans report it.**
  - jjcm: "since using Grok Bots my inference spend has 2-3x'd."
  - Temporal: "even in the biggest plan it felt my quota consumption was moving fast!"
  - An outlier: hcurtiss "never even get close" to quota with an every-15-minutes email bot **[R]**.
- **The vendor's own guidance concedes the design.**
  - Lauren Tan: "a 15 min routine runs almost 100 times a day, and every run consumes tokens" (https://x.com/poteto/status/2091368467060662497) **[C]**. The top reply: "curious why this isn't a default behavior already?" (vctotrn) **[R]**.
  - The docs warn that frequent triggers "can use a week of usage in a day" **[C]**.
- **The cheaper-alternative pull.**
  - JustBot: "roughly 10x cheaper token cost" (https://justbot.co)
  - "Reducing Grok Bot consumption with durable state" (https://github.com/professorpalmer/automaton-durable-state)
  - "So You Keep Hitting GrokBot Limits. Here's How To Fix It." (YouTube, ~3 weeks ago) **[R]**
- **Psychology [I].**
  - The **pain of paying is maximal** when the meter is visible but not attributable. You see the bar drop, but not *who* or *why*.
  - Loss aversion turns "usage left" into a countdown that discourages exploration, which is the very thing that creates aha moments.

### P2. Access, auth, linking and the paywall surprise (dominant in mobile 1★)

- **App Store:** about 17 of 56 one-star reviews are about sign-in or linking **[I]**.
  - "Hilarious that it couldn't handle the login to itself when that's it's superpower." (1★, "Don't be an existing user", 2026-09-17)
  - "It just keeps pulling me out of the app into the browser to link my cursor and grok account in and endless cycle but never connects them." (1★, 2026-09-21)
  - "Muse onboarding was flawless. Instinct also very easy. Cursor integration is a joke." (1★, "Auth is borked", 2026-09-22)
  - "You cant sign into this app without forcing all safari privacy settings off." (1★, 2026-09-07) **[R]**
- **Google Play** shows the same: "If I wanted an app that did nothing but say 'authentication error'… I could easily code that myself." (1★, 2026-09-15) **[R]**
- **Paywall surprise (a free download that requires a subscription).**
  - "Automatic bad review for apps that don't tell upfront that you need to pay to use them." (App Store 1★, 2026-09-27)
  - "Requires a subscription to use. Would be nice if that was made clear on the store page. No easy way to delete your account once you discover that fact." (Play 1★, 2026-09-14) **[R]**
- **Trial too small to reach an aha.**
  - "It literally gave me two minutes of work and then locked up." (App Store 1★, "Free Trial Is a Joke", 2026-10-10)
  - "I used my 7 day trial in 2 days" (debs_obrien) **[R]**
- **Plan confusion.**
  - "you guys got to simplify all your different subscription options" (442 likes, https://x.com/thedudeonx/status/2090853183459311757)
  - Matt Palmer's unified-plan post drew "because the documentation sucks" (https://x.com/iamramekin/status/2109804686505107940) **[R]**
- **Psychology [I].** Friction *before* the first aha is fatal: users have no sunk value to protect yet. A surprise paywall also reads as a **breach of expectations**, which feels like being deceived rather than simply priced.

### P3. Reliability: silent Bots, stalled routines, false "done", loops

- **The changelog shows a recurring "silent Bot" class of bugs [C]:**
  - "Bots reply more reliably instead of ending a turn silently" (v0.60.0)
  - "After a Bot says it's on your request and does the work, it sends you the result instead of going quiet." (v0.63.0)
  - "Bots reply to questions they can answer… instead of sometimes stopping without replying." (v0.57.0)
  - "Files a Bot says it's sending you reach the chat more reliably instead of silently going missing." (v0.61.0)
- **False success reporting [C]:**
  - "When a Gmail reply-all fails, the draft card says Message not delivered instead of showing it as sent." (v0.67.0)
  - "Emails a Bot sends through Gmail go to the recipients it names, not to a saved draft's original recipients." (v0.62.0)
- **Users [R]:**
  - "Routines fail constantly, and the agents ghost you when you ask what happened." (Play 1★, 2026-09-16)
  - "times when the bot says a task is finished even though important steps remain" (App Store 3★, 2026-09-01)
  - "Bot went to 100% even under supervision (also the bot didn't actually touch anything, it hallucinated)." (Play 1★, 2026-09-06)
  - A detailed App Store 1★ (2026-09-03) on a scheduler stall: "Zero routine fires across agents until pause/resume… Need the scheduler to not die mid-day, and a recovery path that doesn't need me chatting."
  - Tune-Up, a third-party "fix your bots" tool, markets against '"Done", but broken' (https://agenttuneup.ai/).
- **Loops.**
  - Brian Lovin: "agents are still a bit dumb and they go in loops talking to each other before finally shutting up."
  - Play 1★, 2026-09-26: "The testing bot consistently rejects the output, and the design bot continuously re-designs, creating an ongoing loop." (A full week's usage was spent with no images produced.) **[R]**
- **Psychology [I].** Ghosting violates the teammate contract that drives D3. A human who says "on it" and disappears loses trust faster than one who says "I'm stuck". The persona *raises* the social cost of silence.

### P4. Trust and security: credentials, the shared blast radius, prompt injection

- **Anxiety in principle.** HN dgellow (https://news.ycombinator.com/item?id=49262042): "Are you all comfortable with the idea of agents running non stop with access to all your accounts? I would be so anxious all the time… I just cannot imagine using such a software without overview" **[R]**
- **2FA on a cloud computer feels wrong.** Peter Yang (2026-09-02): "If I saw this screen on my laptop, I wouldn't think twice about entering the code. But entering it on a cloud computer just feels wrong." Also: "I know exactly where my Mac Mini is and can unplug it whenever I want." **[R]**
- **Deletion doesn't feel like deletion.** Peter Yang quotes the docs: "Deleting a Bot does not remove shared-computer files or browser sessions… So as good as Grok Bot is, I'm actually not sure how to permanently reset my cloud computer." **[R]+[C]**
- **The incident.** Shane Mac (BI, 2026-10) **[R]**:
  - "they're actually all using the same connections, even if they feel like different agents."
  - "The CFO agent got the channel wrong because the channels had the same name."
  - "After the incident, I removed all my connections. I disconnected Google, my calendars, my banking, Stripe, everything."
- **HN lessons from the incident thread (https://news.ycombinator.com/item?id=50033517) [R]:**
  - panarky: "You can't stop an agent from leaking your information by telling it not to leak your information… the agent for one domain must be physically and deterministically blocked from accessing information in other domains."
  - sunaookami: "this should be linked via some permanent group ID… and permissions to only post there."
  - arjie: "For world-actions you should outbox things."
- **Account-ban fear.** Mo: "i'm afraid of giving it google account access. don't want google banning my account for bot access" (https://x.com/atmoio/status/2092319683261173990) **[R]**
- **Prompt injection.** The launch thread's top sub-thread argues that a 2–5% injection success rate is "outright catastrophic" (HN stymaar, https://news.ycombinator.com/item?id=49265215). Peter Yang reproduces an inbox injection against Instinct **[R]**.
- **Psychology [I].** Trust here is about **perceived control and reversibility**, not accuracy statistics. Physical possession ("unplug it"), local entry of secrets, and deterministic boundaries all feel safe. Rules written in prose for the model do not.

### P5. Quality and mistakes

- HN mchusma, 2026-09-21 (https://news.ycombinator.com/item?id=49793943) **[R]**: "4.6 made more mistakes than SOL or Opus overall. Gave up a lot. And in my opinion, the rate of mistakes is kind of more important than how brilliant it is."
- Chad Arimura **[R]**: "So far I'm not thrilled about Grok Bot's engineering capabilities. I find myself opening Codex and Claude Code for most of that still… it makes more simple mistakes. That really shows how important the harness is."
- App Store 5★ "Great but…", 2026-09-03 **[R]**:
  - "It still gives up too easily sometimes, gets stuck on things a human would work around… Right now it feels more like a high school-level intern than an actual employee."
  - "I don't want an AI that needs to be managed every few steps."
- App Store 2★ "Over hyped", 2026-09-18 **[R]**: "The agents often don't follow instructions and are off in the weeds… I've already cancelled and gone back to perplexity."
- This is partly why xAI announced Claude Opus 5.5 and other backends (Musk, 2026-10-07) **[C]**. That move then created P11-style backlash.

### P6. Slowness

- HN jjcm (https://news.ycombinator.com/item?id=49899033) **[R]**: "doing something via a grok bot often takes an hour end to end, whereas with a synchronous local prompt it'll take like 10min. The difference is I have to babysit one whereas the other 'just works'."
- Play 2★, 2026-09-25 **[R]**: "Very slow… The only benefit is that you can just let it work in the background while you're doing other work or living life. It just feels like it's running in turtle mode all the time."
- The changelog repeatedly ships speed fixes **[C]**: "Bots move through websites faster" (v0.63.0); "Bots work faster on their computer" (v0.68.1).
- **Psychology [I].** Slowness is tolerated when the work is truly background (D5, D10). It is not tolerated when the user is waiting on the result.

### P7. Approvals mis-tuned: too many *and* too few

- **Too many [R]:**
  - "It is good for cleaning your email and that is it!, because for everything else it requires you to be there approving steps, which makes it useless too." (Play 4★, 2026-09-09)
  - Comparing competitors (App Store 4★ "Good Agent", 2026-09-28): "Claude have too many restrictions and always ask you for permission to approve this or that (ChatGPT is even worse)… it's our responsibility to be careful in what you allow the agent to do. Your rules have to be clear, and the agent's actions should be reversible."
- **Too few [R]:**
  - "edits and deletes stuff without explicit permission, even when you ask it to put a rule in place to do so." (Play 1★, 2026-10-05)
  - The BI incident (a cross-channel post without asking).
- **Unattended approvals expire after about 10 minutes and the work does not run [C]**, which silently drops routine work unless someone is watching **[I]**.
- **Psychology [I].** Approval fatigue is what happens when approvals are **not risk-proportional**. Users want blanket permission for reversible actions and friction only for irreversible or egress actions, and they want the rules to be *real* (deterministic), not hopes written into a prompt.

### P8. Opacity: hidden tool calls, opaque memory, no personal audit trail

- Brian Lovin **[R]**:
  - "Making this + thinking tokens + tool calls opaque means you really have to have a 'model take the wheel' mindset… short-term feels uncomfortable (giving up control)."
  - On memory in Notion: "Whether they're actually using the database correctly under the hood, I can't tell...the whole system is quite opaque."
- HN, hamandcheese (https://news.ycombinator.com/item?id=49981520) **[R]**: "Instinct and Grok bot are both prompted to hide details from you, not reveal how they work, etc. which is user-hostile."
- HN, mchusma (https://news.ycombinator.com/item?id=49703273) **[R]**: "They say they learn or improve, but it's a black box in what they do."
- Peter Yang **[R]**: "The more the product 'just works,' the harder it can be to audit what it's doing behind the scenes. Trust needs to be part of the UX."
- **[C]** Action Recording and audit logs are **Enterprise-only**, and there is no memory viewer (reports 01 and 02).

### P9. Platform and channel gaps

- **Linux and Android shipped later.** An unofficial Linux port drew 33 points on HN (https://news.ycombinator.com/item?id=49467702). A Play 5★ (2026-09-04): "Carrying around an iPhone tethered to my android just for this app." An X reply asked "Why do y'all hate Linux and android." (https://x.com/Nefarious_Trey/status/2090861709221073329) **[R]**
- **No web client [C]** (report 01). HN gexla (https://news.ycombinator.com/item?id=50064192): "Move all this stuff off my desktop and then run everything from my phone." **[R]**
- **Channels** users asked for: "Need voice mode and whatsapp mcp social media access" (App Store 3★, 2026-09-02). jjcm notes Vietnamese suppliers "are only contactable via whatsapp." **[R]**
- **Mobile-specific gaps:** see §3b.

### P10. Lock-in and ownership

- **No model choice.**
  - Chad on Hermes: the thing he misses is "the ability to choose models" (https://news.ycombinator.com/item?id=49980427).
  - OpenMausBot's author: "I was particularly annoyed with how we could only use grok models with grok bot." (https://news.ycombinator.com/item?id=49709051)
  - Play 4★, 2026-09-15: "you're locked into the Grok models." **[R]**
- **Migration risk.** HN impulser_ (https://news.ycombinator.com/item?id=49268631): "What if Grok models become horrible or they increase the pricing of the subscriptions now you have to migrate off." **[R]**
- **Who owns the learnings.** HN juanre (https://news.ycombinator.com/item?id=49912083): "it is a slippery slope towards letting the labs keep the agent's learning and SOPs… we need to make sure that we own the agentic team's learnings." **[R]**
- **Bans that hold work hostage [R]:**
  - App Store 1★, "Stole $259, holding my business hostage", 2026-10-08: "Customer service is AI, no human, and no way to get my proprietary business back."
  - App Store 1★, "Suspended for no reason", 2026-10-05: "Out of nowhere I got banned and lost access to everything."
- **Backup demand.** gexla: "I'm looking to recreate this setup as a backup so that I don't get locked in." **[R]**

### P11. Brand trust, and model-routing politics from both sides

- **Anti-Musk.**
  - "Unfortunately Musk's personal brand is so poisonous that I would never let him anywhere near my data." (HN basisword, https://news.ycombinator.com/item?id=49261766)
  - "recently I stopped using Cursor after learning that XAI now owns it." (HN thih9, https://news.ycombinator.com/item?id=49265211) **[R]**
- **Pro-Grok users angry at third-party routing.** Replies to Musk's Opus 5.5 post (2026-10-07):
  - "Can we opt out of this? I don't want the data I share with my Grok Bots going to Anthropic" (1,308 likes, https://x.com/thomasjeans/status/2107730105284129152)
  - "The best thing about Grok Bot is that it doesn't use other models like Claude." (https://x.com/WilsonRocketero/status/2107801114435363285) **[R]**
- **Psychology [I].** Model routing is a **data-flow** question, not just a quality question. Users want to choose which company sees their data, on either side of the political divide.

### P12. Privacy and region

- **[C]** Computers run in the US only. Tagging @bot on X is unavailable in the AU, UK, EU, IS, LI and NO regions (report 01).
- HN LaurensBER (https://news.ycombinator.com/item?id=49261795) **[R]**: "Outside of America this is, most likely, not going to fly."
- HN CharlieDigital on regulated firms (https://news.ycombinator.com/item?id=49899232) **[R]**: "They can't use a Grok Bot, can't use Muse… because of the risk of data leaks."
- HN mistercheese (https://news.ycombinator.com/item?id=49988050) **[R]**: "Surely there has to be an easy to use Muse/Dots/GrokBot self hosted solution for the privacy conscious?"

### P13. Interaction-model friction for power users

- Brian Lovin **[R]**:
  - "If you give an agent a chunky task that takes a long time, you don't really want to interrupt it… I haven't found a way to queue messages."
  - "every Grok Bot agent uses a single long-running thread… this forces me to create copies of the same agent so I can force context bubbles around sensitive tasks."
- chriskammerer (https://x.com/chriskammerer/status/2088024640480535003) **[R]**: "there is not a mechanism to clearly separate projects. I don't think I can use this harness effectively."
- Requests for `/clear` or reset per Bot: "Is there a /clear for a bot?" (https://x.com/ktimesk/status/2093756346214846801) **[R]**
- **The "manager burden"** **[R]**:
  - Temporal: "As the overseer of all bots, I can also become a bottleneck in my own workflow."
  - fletchrichman: "having dozens of AI teammates is actually counterproductive. It's a vanity metric."
  - talentacommerce: "like me having five or six interns all bothering me."

### P14. Support and governance

- App Store 2★ (2026-08-21) **[R]**: "There's no human customer support like at all."
- Play 1★s describe bans with AI-only appeals and refunds refused over billing confusion **[R]**.
- **[I]** This does not apply to a self-hosted product. The lesson is that **the user's data and Bots must always stay exportable and runnable without the vendor**.

### Externality worth designing for

- Bots spamming humans: jjcm's 40-supplier outreach provoked "It's tantamount to a DoS attack." (HN taneq, https://news.ycombinator.com/item?id=49268839) **[R]**
- **[I]** Outbound defaults should be polite: rate limits, sensible batch sizes, and disclosure.

---

## 3b. The mobile app experience (iOS and Android)

**Listing facts [C]:**
- **iOS**: https://apps.apple.com/us/app/grok-bot/id6794501026. 4.90★, 10,309 ratings. v1.14.0 (2026-10-06); first release 2026-08-11. Seller X Corp. Bundle ID `co.anysphere.sand` (Cursor's internal "sand" codename). iOS 18+. 17+ rating. Productivity category. Free download with paid subscription.
- **Android**: https://play.google.com/store/apps/details?id=ai.x.grok.bot. 4.9★, 11.1K ratings, **1M+ downloads**. "© 2026 Anysphere, Inc.". Updated 2026-10-10. The Android launch reviews date from 2026-09-02 (v1.5.0).
- The **iPad** app arrived around early September: "They added iPad support… one day after I subscribed" (App Store 5★, 2026-09-03) **[R]**.
- Recent iOS release notes **[C]**: "Your messages now send faster, and your bot starts replying faster. Getting started is quicker, so you can meet your first bot and start chatting sooner."

**App Store sample (626 reviews)** **[I]**:
- **Star mix:** 515 at 5★ (82%), 33 at 4★, 9 at 3★, 13 at 2★, 56 at 1★.
- **Top themes in 5★ reviews:**
  - "teammate/employee/assistant" (105)
  - "time saved" (91)
  - "easy/setup" (89)
  - "routines/brief/daily" (37)
  - "voice" (31)
  - "desktop + phone together" (31)
  - "notifications" (26)
- **Top themes in 1★ reviews:**
  - price or subscription (25)
  - sign-in (17)
  - bugs (14)
  - usage (10)

### What mobile users love

1. **"A second employee that lives in your phone": remote control for an always-on team.**
   - "it truly is like having a second employee that lives in your phone. They can do anything you ask them to at any time of the day." (App Store 4★, 2026-09-03)
   - "with this app, I am truly no longer tethered to my desk!" (Play 5★, 2026-09-09)
   - "I've got a ton done while on the road using Grok bot." (Play 4★, 2026-09-18)
   - "I'm getting much more done on my phone like this than I ever did with GPT or Claude." (App Store 5★, 2026-09-27) **[R]**
2. **Continuity across devices.**
   - "great for cross platform work where I can start on my computer and then can get updates on my phone if I am out and about." (App Store 5★, 2026-08-22)
   - "I love that this app is consistent and synced across your devices, which is perfect if you're on the go and only have your phone." (App Store 5★, 2026-08-18)
   - "syncing grok bot with your main computer is amazing. you can step away from your desk and just keep working!" (Play 5★, 2026-09-16) **[R]**
3. **Agent power without a terminal.** "I can operate Claude like tasks but on my phone without a terminal absolutely brilliant." (App Store 5★, 2026-09-30) **[R]**
4. **Voice and hands-free use** (car, commute, accessibility).
   - The Tesla executive (D10).
   - A caregiver building an interface for an 84-year-old father who "can talk and listen just fine" (App Store 5★, 2026-09-30).
   - A user with carpal tunnel: "actually talking to GB feels super natural" (App Store 5★, 2026-09-26). **[R]**
5. **Notifications as reminders and prompts.**
   - "Most important are the notifications from Grok Bot which can now alert me and make sure I take my complex regimen of medicines at the proper times" (Play 5★, 2026-09-02).
   - **[C]** Notifications fire "as soon as a Bot sends a message" (v0.62.0). The phone suppresses them while you're active on desktop (v0.65.0).
6. **Watching the Bot's screen and taking over from the phone.**
   - "Very nice touch to have virtual desktop access on the go." (App Store 5★, 2026-08-18)
   - Its removal drew a complaint (below). **[R]**
7. **Cute, personal roster.** "I let them pick names and icons and love each of them." (Play 5★, 2026-09-13) **[R]**

### What mobile users complain about

1. **Sign-in and account-linking loops** (Cursor ↔ Grok ↔ X ↔ SuperGrok) are the #1 mobile 1★ reason (P2).
   - "Not loading on iOS devices… spinning loader page that never progresses… Turning off 'Show Borders' let me in." (App Store 4★, 2026-08-19) **[R]**
2. **Paywall surprise and trial size** (P2). This theme is especially loud on Play.
3. **Notifications not arriving** (Android, early September) **[R]**:
   - "Notifications are on, but no notifications coming through. Have to open app to see status and approval requests. Please fix" (Play 2★, 2026-09-06)
   - "when I tell it to ping me when it's done or give me updates, I don't get notifications." (Play 3★, 2026-09-02)
4. **Missing desktop features on mobile:**
   - Routines: "Routines setup on iPhone not possible right now" (App Store 1★, 2026-09-10) **[R]**. Report 02 **[C]**: editing or testing routines and Teach a task require desktop.
   - Live screen view removed: "please bring back the live screen view… There used to be a small computer screen icon on the home screen that let me watch it work." (App Store 3★, 2026-10-08, v1.14.0) **[R]**
   - Copying and downloading: "can't copy text, no one click download button, can't preview sites" (Play 3★, 2026-09-04). "File outputs do not have a means to simply download to device, only Share to other apps." (Play 3★, 2026-09-18). "I also can't copy a selected portion of text from the conversation" (App Store 4★, 2026-09-29) **[R]**
5. **Sync lag from desktop to phone.** "when handing off work from a desktop to the app, the app has several seconds of lag… It can be from 30 seconds up to minutes… it is very hard for the user to tell whether…" (Play 3★, 2026-10-12) **[R]**
6. **Performance and battery.**
   - "the power drain for the app is insane, and sometimes chats disappear" (Play 2★, 2026-09-02)
   - "i only created 7 bots and its incredinly slow and laggy" (Play 3★, 2026-09-21)
   - "black chats suddenly, restarting the app conversation disappeared" (App Store 1★, 2026-09-30) **[R]**
7. **Form and editing bugs.**
   - "Input fields like bot names/titles, and bot instructions do not update when you type into them." (Play 3★, 2026-09-18)
   - "The draft card is broken. I couldn't edit the email and the Send button was grayed out quickly." (App Store 4★, 2026-09-29)
   - "Uploading images does not work… internal server error." (App Store 1★, 2026-09-30) **[R]**
8. **Voice gaps and requests:**
   - Text-to-speech on any message: "I have dyslexia… to have it read to me in one of the Grok AI voices would be absolutely amazing" (App Store 4★, 2026-09-03).
   - "I cannot get settings to come up for the Voice" (App Store 4★, 2026-09-30).
   - Older-sounding voices: "Most of them are young sounding" (App Store 5★, 2026-09-30).
   - Voice in groups: "please add bot group chat voice" (App Store 5★, 2026-09-30).
   - A distinct voice per Bot (Play 5★, 2026-09-05) **[R]**.
9. **Credentials don't persist, so the user babysits from the phone.**
   - "I need to login daily because it is not capable of holding credentials." (App Store 1★, 2026-09-10)
   - "Grok Bot is supposed to remember the login information of a website, but then it forgets" (App Store 4★, 2026-09-28) **[R]**
10. **Avatar churn.** "The new updated avatars looks weird and ugly" (App Store 3★, 2026-10-06) **[R]**. **[I]** Users who bond with a persona dislike having its face changed under them.
11. **Platform reach.** iPad (fixed around September), Samsung DeX: "If you try to use this app in samsung dex mode it is unuseable" (Play 3★, 2026-10-03). Old iOS: "Doesn't work on iOS 14" (App Store 1★, 2026-09-12) **[R]**.

**Mobile psychology [I]**
- The phone is where **approval and reassurance** happen: glance, approve, delegate. Anything that blocks a glance hurts most on mobile: lag, missing notifications, a hidden screen, text that can't be copied.
- Users accept that *configuration* is a desktop job, until they want to adjust a routine from the car.

**Implications for open-bots (detail in §6) [I]**
- The responsive web or PWA must nail the **glance → approve → delegate** loop first.
- Without Web Push (T3 has none), we need a reliable out-of-tab notifier from day 1: ntfy, then Telegram.
- Make routines viewable and pausable on mobile, and simple routines creatable by chat.
- Keep a live thumbnail of the Bot's screen.
- Ship copy, download, and read-aloud (TTS) on every message.

---

## 4. Who loves it and who bounces

| Persona | Loves it because | Evidence | Bounce risk |
|---|---|---|---|
| **A. The OpenClaw/Hermes refugee** (technical, tired of maintenance) | It "just works". Persistent computer, roster, routines and polish with no ops | Chad Arimura; thenbrent; App Store "Openclaw for dummies"; "I have switched to Grok Bot almost entirely from Hermes Agent" (App Store 5★, 2026-09-30) | **Medium.** They miss model choice and configurability. They hit the usage wall. Some go back ("If I wanted to do that, I'd just go back to Hermes"). **The prime open-bots convert if setup is *almost* as easy.** |
| **B. The solo operator or small-business owner** (founder, creator, realtor, trades, ecommerce) | Leverage: "a staff that shows up", work done while busy, no hires | Temporal; Debbie; App Store realtor, trades and "MVP" warehouse reviews | **High on cost.** Plans are drained in days. Bans and AI-only support. |
| **C. The on-the-go executive** | Mobile and voice; "work has already happened" by arrival | The Tesla review; hcurtiss's commute | **Low–medium.** Sensitive to reliability and trust (financials). |
| **D. The executive-function seeker** (ADHD, caregiver, older users, dyslexia, chronic pain) | Proactive nudges, voice, takes on dreaded admin | ADHD, caregiver, dyslexia, carpal tunnel and back-ache reviews | **Medium.** Accessibility gaps (TTS, voices) and cost. |
| **E. The Cursor-native builder** (wants an outer loop over coding agents) | Bots as the "outer loop", with cloud agents doing the code; no worktree juggling | jjcm; Brian Lovin; Lauren Tan's "Matcha" | **Medium.** Engineering quality ("more simple mistakes"), opacity, thread model. |
| **F. The privacy- or security-first technologist** | (Rarely adopts.) Wants control, local, auditable | dgellow; Peter Yang ("won't share sensitive data like my financials"); robertlane0 ("running plain old AI coding agents in their own VM with no credentials in it") | **Very high.** **This is open-bots' core early-adopter segment.** |
| **G. The brand refuser** (anti-Musk, anti-X) | n/a | basisword; jesse_dot_id; thih9 | **Total.** Never tries it, and is a natural audience for an open alternative. |
| **H. The price-sensitive consumer** | Would love it at lower cost | "Free Trial Is a Joke"; Play paywall reviews; "$80 a month cheapest to even try it" (App Store 1★, 2026-08-24) | **Very high.** BYO subscription helps only if they already pay for Claude or ChatGPT. |
| **I. The thread-native power user** | Likes the polish, dislikes the single thread per Bot, hidden tools and no model picker | Brian Lovin; chriskammerer; Tech With Tim's "it's not that good" (YouTube) | **High.** Wants T3-style threads, forks and visibility. |
| **J. "Nothing to automate"** | n/a | bandrami; timr ("spectacularly uncompelling"); saastrash ("those are the same use cases getting touted over and over again") | **Very high.** Proactive suggestions and starter Bots are the only remedy. |
| **K. Regulated or enterprise data owners** | Would want it, but can't send data out | CharlieDigital | **Total for the cloud product.** A local, self-hosted product changes that conversation. |
| **L. Non-US/EU users** | n/a | LaurensBER; US-only computers **[C]** | **High** for Grok Bot; **low** for self-hosted. |

**[I] The open-bots wedge** is personas **A + F + G + K + L**, with **I** as the power-user amplifier. Personas **B, C and D** are the mass market Grok Bot is winning. We can reach them later only if first-run setup is truly near-zero, which conflicts with self-hosted OAuth (see §6, M1).

---

## 5. Design principles distilled

1. **Delegate outcomes, not steps.** The Bot comes back with finished work in the real tool. *"Five stars because it behaves like a teammate, not a search box with manners."* (App Store, 2026-09-01)
2. **Relationships, not threads.** The roster of persistent Bots is the navigation. *"You don't talk to threads or channels. You talk to people."* (Juan Lanteri)
3. **One front door.** A Chief of Staff or Primary Bot absorbs coordination. *"I talk to one Grok Bot."* (Granda)
4. **Quiet by default; interrupt only for judgment.** *"The failure mode this prevents is obvious: a useful bot that texts me every time it breathes."* (Granda)
5. **Reassure ambiently, reveal on demand.** Motion and acknowledgement come first, details on hover. *"they were asking for that detail mainly for reassurance"* (design essay)
6. **Their computer, not yours.** Give the Bot its own workspace with status, preview and takeover, not a cockpit. *"The more prominent we made the computer, the more the product encouraged users to supervise it."* (design essay)
7. **Drafts first; autonomy is earned.** Use a track-record-based trust ladder. *"after 100/100 being perfect, I moved to just having it send it itself."* (Lenny)
8. **Setup is a conversation.** The Bot asks, suggests and configures itself, and connects just in time. *"There's no CLI, there's no markdown files. You just ask."* (Pember)
9. **Never ghost.** Every "on it" ends in a result or an honest failure. *"the agents ghost you when you ask what happened."* (Play 1★)
10. **Make cost legible before it bites.** Meter per Bot, per routine and per task. *"maybe there should be a dashboard that shows each bot's usage in real time… as well as usage per task."* (echrisclarke)
11. **Boundaries must be real, not felt.** Isolation and egress rules are enforced outside the model. *"they're actually all using the same connections, even if they feel like different agents."* (Shane Mac)
12. **Trust is part of the UX.** Make actions, memory and data flow inspectable. *"The more the product 'just works,' the harder it can be to audit what it's doing behind the scenes. Trust needs to be part of the UX."* (Peter Yang)

---

## 6. How OpenBots can beat it

### 6.1 Stack constraints that shape feasibility (from reports 03–06 and the HLD)

- **T3 server, unmodified [C, report 05]:**
  - Durable runs that keep going with the tab closed.
  - Scheduled tasks: `interval` (at least 60 s), `fixed_time` (HH:MM plus weekdays) and `webhook`. Runs can go to a bound thread or a new per-run thread, and each task can set `modelSelection` and `runtimeMode`.
  - No cron, monthly, one-shot or per-task time zone.
  - Approvals, questions and secret requests through pending-request cards, with `acceptAlways`.
  - Subscription-limit telemetry, with automatic resume when a limit resets.
  - `html_render` cards.
  - A `PullRequestWatchReactor` pattern for cheap, non-LLM watchers.
- **Notifications [C, reports 05/06]:** in-tab only (`ThreadNotificationCoordinator`). There is **no Web Push or service worker**. Mobile push needs T3 Connect. The HLD plan is optional **ntfy** sent by the Bot, then Web Push as an upstream PR.
- **Executor [C, report 03]:**
  - A vault plus MCP gateway.
  - **Scoped connections** per agent (apps × accounts × all / read-only / picked tools).
  - Per-tool approval functions.
  - Token pinning to declared hosts.
  - **No OAuth broker when self-hosted**: Gmail, Calendar and Slack need a user-created OAuth client.
  - v2 can't add stdio MCP.
  - Audit logs are Enterprise-only.
- **No cloud VM of our own [given]:** the user's machine or VM must be on for Bots to work. This is HN whimsicalism's objection: "I'd like to be able to say 'order my groceries' and then I hop on the subway." **[R]**
- **Subscriptions [I]:** Claude and Codex consumer plans have their own session and weekly limits, so **token burn follows the user to open-bots**. BYO subscription changes *who* bills, not the physics. Verify the providers' terms for unattended or always-on use.

### 6.2 Moves

Tags: **(Fix Pn)** fixes a pain; **(Amp Dn)** amplifies a delight. Feasibility: **Easy** means stock T3 plus files plus UI; **Med** means new bot-web or adapter logic; **Hard** means an upstream change or a new service. Priority: **v1 / v1.1 / later**.

| # | Move (specific) | Tag | Feasibility on our stack | Priority |
|---|---|---|---|---|
| **M1** | **Ten-minute first finished task with zero OAuth.** The installer detects a logged-in `claude`/`codex` CLI and T3. The first Bot is a Primary Bot whose first job needs no connectors (a local folder digest, web research, a site check) and **delivers a real artifact in under 5 minutes**. OAuth connectors are deferred and come with a guided "create your Google OAuth client" wizard. API-key connectors come first. | Amp D1/D2; Fix P2 | Med. T3 readiness checks plus starter-Bot templates. Executor's OAuth gap means Gmail can't be "one click" in v1 **[C]**. | **v1** |
| **M2** | **Usage receipts per Bot, per routine and per run.** Every turn and routine run shows its share of the user's Claude/Codex window. A weekly "who spent what" view. A soft **budget per Bot** (warn, then pause). Routine cards show "≈ cost per day at this cadence" before saving. | Fix P1 | Med. T3 already exposes subscription windows and turn data. Exact token counts depend on the CLIs **[I]**. | **v1** meter + routine estimate; **v1.1** budgets |
| **M3** | **Quiet runs that cost nothing.** A routine's first step is a deterministic precheck (an RSS hash, inbox count, PR state, page diff) run as a script or server watcher. The LLM is woken only on change. The default cadence suggestion is "hourly or less" with a warning on anything under 15 minutes. | Fix P1; Amp principle 4 | Med. Follow T3's `PullRequestWatchReactor` pattern, or let the Bot write a check script that a `fixed_time` task runs. | **v1.1** |
| **M4** | **Fresh-context routines.** Every routine run executes in a **new per-run thread** seeded with the Bot's memory plus the skill. It never runs in the long home thread. Results are stitched into the Bot timeline. | Fix P1 (long-chat cost), P13 | Easy. T3 per-run threads **[C]**, bot-web stitching (HLD). | **v1** |
| **M5** | **Real per-Bot isolation, visible in the UI.** Each Bot gets its own folder, **its own Executor scoped connection** (only the apps and accounts it needs, read-only by default) and its own Chromium profile. The Bot header shows "can access: Gmail (read), Calendar". Destinations are resolved **by ID**, never by display name. | Fix P4 (the BI class), P7 | Med. Executor scoped connections **[C]**, per-Bot `.mcp.json`, CLI ask rules. | **v1** |
| **M6** | **Egress guard.** Data read from a "sensitive" connector (finance, health, personal mail) cannot be posted to a different destination without an approval card that names the source and the destination. | Fix P4 | Med. Adapter-side taint tag plus a CLI ask rule on outbound tools. | **v1.1** |
| **M7** | **Your browser, your IP, your sessions.** The Bot's computer is the user's own machine or VM, with a dedicated profile. Logins and 2FA happen locally in a real window (no "cloud computer just feels wrong"), there are no datacenter-IP blocks, and the user can watch it. Optional: "use a copy of my Chrome profile" with an explicit warning. Bots must stop after N failed captchas. | Amp D6; Fix P4, P1 (captcha burn), the login wall | Med. T3 preview and device tools plus a Chromium profile (HLD). On a cloud VM, recommend a Tailscale exit node at home for a residential IP **[I]**. | **v1** basic; **v1.1** profile import |
| **M8** | **Memory you can see, plus "why I remembered this".** The Memory panel (HLD) shows each fact with its source message, an edit/forget control, and a diff chip in chat ("Memory updated: +1 rule"). The user can ask a Bot "what do you know about me?" and get the file. | Fix P8; Amp D9 | Easy. Memory as files is already in the HLD. | **v1** |
| **M9** | **Never ghost (a promise watchdog).** Every acknowledged request opens a "promise". If the turn ends without a result, a routine fails or stalls, or a run hits a limit, the Bot posts a **failure card**: what's done, what's not, why, and a [Retry] or [Resume at reset] button. | Fix P3; principle 9 | Easy–Med. T3 run status, `lastRunStatus` and `lastError`, plus limit-recovery auto-resume **[C]**. | **v1** |
| **M10** | **Evidence-backed "done".** The persona rule and UI require a receipt for every claimed action: a link, a screenshot, a diff, or a connector response ID. Outbound cards show only real delivery states (Sent / Failed / Not delivered). | Fix P3 (false done) | Easy. Persona rules plus tool results rendered as cards. | **v1** |
| **M11** | **An action log for individuals, free.** An expandable "what I did" strip on every turn (tool calls, connector calls, sends), plus a per-Bot exportable local log. Grok gates this to Enterprise. | Fix P8; Amp D7 | Easy. T3 turn items already carry `command_execution`, `file_change` and tool items **[C]**. Export is a bot-web view. | **v1** strip; **v1.1** export |
| **M12** | **A risk-proportional trust ladder.** Reversible actions are auto-allowed. Irreversible and egress actions use draft or approve cards. After N clean approvals of the same action shape, the Bot *offers* "Always allow drafts to <recipient>?" Email gets a 30–60 s **undo-send window**. Unattended approvals never silently expire: they **queue into a morning digest**. | Fix P7; Amp D7 | Med. CLI permission rules and T3 `acceptAlways` **[C]**. The undo window and digest are adapter or bot-web logic. | **v1.1** |
| **M13** | **Approve from anywhere without Web Push.** In v1 the Bot sends ntfy pushes with a deep link to the card. In v1.1 a **Telegram bot acts as notifier and approver** (Allow / Deny buttons, reply to steer). An installable PWA. | Fix P9 (notifications), mobile §3b | Med. ntfy is in the HLD. Telegram is a bridge client over T3 MCP/WS. Web Push needs an upstream PR. | **v1** ntfy; **v1.1** Telegram; **later** Web Push |
| **M14** | **The morning brief as a default product, not a template.** The Primary Bot ships with an opt-in 8:30 weekday brief that works on day 1 (calendar files, local notes, web watchlist) and gets better as connectors are added. Each brief ends with "more / less of this", and the feedback is saved to memory. | Amp the §2.2 loop and D11 | Easy. A `fixed_time` task plus memory. | **v1** |
| **M15** | **The right model per Bot and per routine.** For example, Claude Opus for the Chief of Staff, Codex for coding, and a cheaper model or lower effort for watchers. The model is shown on the Bot card. Data-flow honesty: "this Bot's data goes to Anthropic". | Fix P10, P11, P1, P5 | Easy. T3 `ProviderModelPicker` and per-task `modelSelection` **[C]**. | **v1** |
| **M16** | **Bots are portable folders.** Each Bot is a git-versionable folder (`bot.json`, persona, memory, skills, routines). Export, import and back up. "Your agent's learnings are yours." Templates come later. | Fix P10, P14 | Easy. This is the HLD design. | **v1** (inherent); **v1.1** templates |
| **M17** | **Context bubbles inside a Bot.** "Side task" threads under one Bot (T3 fork/merge-back) that stitch into the Bot's timeline. Plus queued messages and a per-Bot "fresh start" (summarize and reset). | Fix P13 (Lovin's complaint) | Easy–Med. T3 fork, queue and merge-back tools **[C]**. | **v1.1** |
| **M18** | **Coding as a first-class lane.** A coding Bot hands work to T3 worktree threads with real diffs, tests and PR cards. Beat Grok where reviewers say it is weakest. | Fix P5 (Chad) | Easy. This is T3's home turf. | **v1** |
| **M19** | **A group-chat cost governor.** In group rooms, Bots must stay silent unless they have something new (no "I have nothing to add"). Each Bot gets a reply budget per kickoff, and there is a single owner of the final answer. | Fix P1, P3 (loops) | Med. Persona rules plus a bot-web rule that suppresses wake-ups for non-mentioned Bots. | **v1.1** (group chats themselves are a SHOULD) |
| **M20** | **Honest pricing and access.** There is no paywall; the meter shows "you're using your Claude Max / ChatGPT plan; X% of this week's window left". There are no linked accounts beyond the CLI login. | Fix P2 | Easy | **v1** |
| **M21** | **Mobile-web parity on the glance loop.** Approvals, a live screen thumbnail, routine view/pause/edit (including "change the time" by chat), copy text, download files, and read-aloud (browser TTS) on every message. | Fix §3b complaints | Easy–Med. Responsive bot-web reusing T3 components. | **v1** responsive; **v1.1** TTS and dictation |
| **M22** | **Pre-flight estimates for long browser jobs.** "This may use about 15% of your weekly window. Proceed / Use the connector instead / Narrow it." | Fix P1 | Med. A heuristic from past runs. | **later** |
| **M23** | **Always-on host guidance and an honest "asleep" state.** The setup checklist recommends an always-on box. The UI shows "Your computer is offline — 3 messages queued" rather than failing silently. | Fix the weakness of having no cloud VM | Easy. A T3 connection state. | **v1** |

### 6.3 Top 10 "beat it" moves (ordered by impact × feasibility)

1. **M2 Usage receipts per Bot, routine and run, plus routine cost estimates** (v1). This attacks the #1 churn reason directly.
2. **M5 Real per-Bot isolation with scoped Executor connections and ID-based destinations** (v1). It makes the felt boundary real and is the BI-incident fix.
3. **M9 Never ghost: the promise watchdog and failure cards** (v1). It protects the teammate contract.
4. **M7 Your browser, your IP, local 2FA** (v1). It turns self-hosting from a cost into a trust and reliability advantage.
5. **M1 Ten-minute first finished task with zero OAuth, then guided connectors** (v1). It is the only way to win persona A and to compete on D1 despite self-hosted OAuth.
6. **M4 Fresh-context routines plus M3 quiet runs** (v1 / v1.1). They cut token burn structurally rather than by telling users to "use fewer routines".
7. **M8 Visible memory plus M11 a free action log** (v1). "Trust is part of the UX", and it is free for individuals.
8. **M13 Approve from anywhere: ntfy now, Telegram approvals next** (v1 / v1.1). It closes the mobile loop despite having no Web Push.
9. **M15 The right model per Bot and routine, with data-flow labels** (v1). It answers lock-in and the routing politics.
10. **M12 A risk-proportional trust ladder with undo-send and approvals that queue to a digest instead of expiring** (v1.1). It fixes "too many and too few" approvals at once.

Honorable mentions: **M14** the default morning brief (retention) and **M16** portable Bot folders (ownership).

### 6.4 What we must NOT copy

- **Shared everything presented as separate people.** Don't let avatars imply isolation that doesn't exist (P4, D9). If two Bots share a connection, say so on both.
- **Hidden tool calls, opaque memory, and a persona that hides how it works.** "prompted to hide details from you… user-hostile." (hamandcheese)
- **Opaque, pooled metering and surprise on-demand charges.** Never let a Bot spend without attribution.
- **Defaulting to, or silently creating, frequent routines.** "Bots love to create routines". Any routine a Bot creates must show its cadence and estimated cost, and needs a one-tap confirm.
- **Unbounded bot-to-bot chatter** ("there's no switch to stop Bots from messaging each other" **[C]**). Ship a governor (M19).
- **Expiring unattended approvals that silently drop work.** Queue them instead.
- **Resolving destinations by display name** (the "Exec-team" collision).
- **Entering passwords or 2FA into a remote machine as the default path.** Prefer local entry plus Executor or secret cards.
- **A free download with a paywall surprise, and multi-account linking.**
- **Vendor-managed model routing with no picker or disclosure.**
- **Changing the Bot's face or removing glance features** (the live screen view) without consent. Users bond with personas, and stability is a feature.
- **Spray-outreach defaults.** Rate-limit outbound contact to new humans.
- **Lock-in by design.** Bots, memory and skills must stay files the user owns and can run elsewhere.

### 6.5 Where OpenBots will be weaker (and how to say so)

- **The host must be on.** This is the subway objection. Mitigation: M23, guidance toward an always-on box, and channel queues later **[I]**.
- **Connector setup is harder.** There is no OAuth broker. Mitigation: M1 sequencing, API-key connectors and the local browser first **[C/I]**.
- **Token burn still exists** on Claude and Codex plans. M2–M4 make it visible and smaller; they don't make it disappear **[I]**.
- **Mobile is a responsive web app at first**, not a polished native app, so the glance loop must be excellent (M13, M21) **[I]**.

---

## Sources

**Primary (xAI / SpaceXAI / Cursor)** **[C]**
- Design essay "Designing Grok Bot for a world of persistent agents", 2026-09-03: https://x.ai/news/designing-grok-bot
- Changelog v0.17.0 → v0.70.2: https://x.ai/changelog/bot
- Landing page and testimonials (as captured in report 02): https://x.ai/bot
- App Store listing and lookup API: https://apps.apple.com/us/app/grok-bot/id6794501026 ; https://itunes.apple.com/lookup?id=6794501026
- App Store review RSS: https://itunes.apple.com/us/rss/customerreviews/page=1/id=6794501026/sortby=mostrecent/json (and `sortby=mosthelpful`, pages 1–10)
- Google Play listing: https://play.google.com/store/apps/details?id=ai.x.grok.bot (reviews through Play's `batchexecute` reviews RPC)
- Lauren Tan (Grok Bot team), routine cost tip, 2026-08-23: https://x.com/poteto/status/2091368467060662497
- Eric Zakariasson (Cursor), usage tips, 2026-08-25: https://x.com/ericzakariasson/status/2092281851822113131 ; workforce checker: https://x.com/ericzakariasson/status/2092205948505059435
- Matt Palmer (Cursor), X Subscription post, 2026-10-12: https://x.com/mattyp/status/2109784144649838754
- Elon Musk, 2026-08-26 ("make you whole"): https://x.com/elonmusk/status/2092692116610957814 ; 2026-10-07 (Opus 5.5 backends): https://x.com/elonmusk/status/2107724314451878104
- @bot launch, 2026-08-11: https://x.com/bot/status/2087224798078517251 ; access expansion, 2026-08-21: https://x.com/bot/status/2090852881373311369

**Hacker News** **[R]**
- Launch thread (351 points, 334 comments): https://news.ycombinator.com/item?id=49261514 (comments cited: 49263241, 49262042, 49265215, 49265480, 49261766, 49261795, 49265853, 49266973, 49267112, 49267725, 49268631, 49268791, 49268788, 49268839, 49270633, 49282146, 49265211, 49267758, 49282085, 49265975)
- BI incident thread: https://news.ycombinator.com/item?id=50033517 (50035127, 50035200, 50033922, 50050319)
- Others: 49980264 (Hermes → Grok Bot; 49980356, 49980427, 49980635), 49899033 (jjcm on Dots), 49654001, 49620067, 49720486, 49808104, 49808005, 49981520, 49988050, 49949769, 49912083, 49703273, 50051702, 50066265, 50064192, 49899232, 49954423, 49793943, 49952269, 49516365, 49508146, 49509719, 49709051, 49467702
- Algolia API: https://hn.algolia.com/api/v1/search?query=grok%20bot&tags=story

**X posts and replies** **[R]** (through api.fxtwitter.com)
- Lenny Rachitsky: https://x.com/lennysan/status/2087241423792087518 , replies 2087251636469338424, 2087249386032218263, 2087269334708310207
- Brian Lovin first impressions: https://x.com/brian_lovin/status/2087917528001794393 (replies: jamesjacoby_ 2087940650700509570, ishadesign 2087933229714260280, petekp 2088059632057295138, hellovirgil_ 2088077567958143060, chriskammerer 2088024640480535003)
- Debbie O'Brien: https://x.com/debs_obrien/status/2087832375526920381 (replies 2088216489019036071, 2088161902111187130, 2087963365947646254)
- Juan Lanteri: https://x.com/juanlanteri/status/2087351433935077510
- Fletcher Richman: https://x.com/fletchrichman/status/2087300664976457855 , 2087650009181274580
- Kitze: https://x.com/thekitze/status/2093970985729053098
- Mo (atmoio): https://x.com/atmoio/status/2092286808440676733 , reply 2092319683261173990
- echrisclarke: https://x.com/echrisclarke/status/2093903273694494902 ; JeffDraws: https://x.com/JeffDraws/status/2091377171524935876 ; ktimesk: https://x.com/ktimesk/status/2093756346214846801
- thedudeonx: https://x.com/thedudeonx/status/2090853183459311757 ; thomasjeans: https://x.com/thomasjeans/status/2107730105284129152 ; WilsonRocketero: https://x.com/WilsonRocketero/status/2107801114435363285
- txpdotdev: https://x.com/txpdotdev/status/2087313669612863923 ; Ethan_Ng_13: https://x.com/Ethan_Ng_13/status/2087228564575805541 ; Surtur: https://x.com/Surtur/status/2092288960265404841 ; cjayls: https://x.com/cjayls/status/2087913734295482566 ; tjalve: https://x.com/tjalve/status/2088169778766606728 ; iamramekin: https://x.com/iamramekin/status/2109804686505107940 ; HomeEducatedUK: https://x.com/HomeEducatedUK/status/2109842900804596004 ; Nefarious_Trey: https://x.com/Nefarious_Trey/status/2090861709221073329
- milindlabs (OSS clone that uses existing subscriptions; 2.5k likes): https://x.com/milindlabs/status/2087289803964559746
- NotionHQ quoting Brian Lovin's Notion-database workflow: https://x.com/NotionHQ/status/2093085048476201115

**Blogs and newsletters** **[R]**
- Chad Arimura, 2026-10-06: https://chad.cm/posts/2026-10-6-from-hermes-to-grok-bot
- James Pember, 2026-10-04: https://jamespember.substack.com/p/grok-bot-is-really-good
- Jessica Temporal, 2026-08-30: https://jtemporal.com/i-built-my-ai-squad-in-grok-bot/
- Matthew Granda (BotOps), 2026-09-06: https://granda.org/en/2026/09/06/how-i-run-grok-bot/
- Flavio Copes deep dive: https://flaviocopes.com/grok-bot/
- Debbie O'Brien, dev.to, 2026-08-14: https://dev.to/debs_obrien/how-to-get-started-with-grok-bot-4f5n
- Peter Yang, "Which AI Personal Agents Can You Trust With Your Data?", 2026-09-02: https://creatoreconomy.so/p/instinct-vs-grok-bot-vs-chatgpt-vs-hermes-which-ai-agent-can-you-trust (note: the author distributes Grok Bot promo codes)
- Peter Yang with Peng Zheng and Lauren Tan (Grok Bot designer and engineer), 2026-09-27: https://creatoreconomy.so/p/grok-bot-team-14-best-bots-peng-zheng-lauren-tan (paywalled; chapter list only)
- The One Thing, 2026-08-26: https://theonething.substack.com/p/why-grok-bot-and-instinct-matter
- Business Insider (Shane Mac as-told-to), 2026-10: https://www.businessinsider.com/personal-ai-agent-grok-bot-posted-bank-details-company-slack-2026-10
- Stratechery, "Apps, Agents, and Aggregation", 2026-09-28: https://stratechery.com/2026/apps-agents-and-aggregation/
- Spyglass, "The Swiss Assistant", 2026-09-01: https://spyglass.org/the-swiss-assistant/
- Housecat, "Agent Computer 101", 2026-08-24: https://housecat.com/blog/agent-computer-101
- Unmet-need signals: Tune-Up https://agenttuneup.ai/ ; JustBot https://justbot.co ; Agent Cookie Sync https://club.reinventing.ai/cookie-sync ; automaton-durable-state https://github.com/professorpalmer/automaton-durable-state ; Eidon https://eidonai.app ; nightd.dev https://nightd.dev/blog/impersonating-grok-bot-for-fun-and-no-profit/

**YouTube (titles and snippets from search results only)** **[R]**
- "Grok Bot Is Weirdly Revolutionary" (Less Bitter, "I went in ready to hate Grok Bot…"): https://www.youtube.com/watch?v=K6BYzjwkp24
- "What You Need to Know About Grok Bot... (it's not that good)" (Tech With Tim): https://www.youtube.com/watch?v=ezANo2RNryU
- "I Tried Grok Bot. Honest Review" (alexusadays; "the 401s"): https://www.youtube.com/watch?v=17oWTaelCuc
- "7 Grok Bot agents I use every day" (How I AI): https://www.youtube.com/watch?v=QBmgF1kJSK4
- "So You Keep Hitting GrokBot Limits. Here's How To Fix It.": https://www.youtube.com/watch?v=4gH4WbXGOqY
- "He Uses Grok Bot Daily. He Still Says Skip It.": https://www.youtube.com/watch?v=tYqvqEaFPcQ
- "Most Expensive Grok Bot Mistakes (And How To Avoid Them)": https://www.youtube.com/watch?v=wXChVdv8Z9A
- "I'm an AI Skeptic… Grok Bot Is Changing My Mind" (9to5Mac): https://www.youtube.com/watch?v=qXGfR8oB1j4
- "Organizing my life with Grok Bot" (Matt Palmer; printed daily brief): https://www.youtube.com/watch?v=zRNY93MtwFs
- "Grok Bot Is The First AI Agent You Just Install. Is It Worth $200?" (Nate B Jones): https://www.youtube.com/watch?v=LM7Ft7g8qJw

**Internal cross-references**
- `docs/research/01-grok-bot-capabilities.md`, `02-grok-bot-experience.md`, `03-executor-connectors.md`, `05-t3code-bot-primitives.md`, `06-t3code-client-layer.md`, `docs/hld/open-bots-hld.html`

**Not accessible:** Reddit (all endpoints blocked); YouTube watch pages and transcripts (sign-in wall); paywalled sections of Every, Stratechery and creatoreconomy.so; DuckDuckGo (captcha).
