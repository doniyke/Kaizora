// Training modules for the Enterprise workspace (Charles 2026-11-27: "proper training modules"). Short
// lessons with a "do it now" link each, and a quiz per module scored on the server. Pure.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export interface Lesson {
  key: string;
  title: string;
  /** Paragraphs; a line starting "- " is a list item. */
  body: string[];
  action?: { label: string; href: string };
}

export interface QuizQuestion {
  question: string;
  options: string[];
  answer: number;
  why: string;
}

export interface TrainingModule {
  key: string;
  title: string;
  summary: string;
  minutes: number;
  /** Who it's for; everyone sees every module, these are marked as recommended. */
  forRoles: Array<"owner" | "admin" | "producer" | "reviewer" | "viewer">;
  lessons: Lesson[];
  quiz: QuizQuestion[];
}

const EVERYONE: TrainingModule["forRoles"] = ["owner", "admin", "producer", "reviewer", "viewer"];
const MAKERS: TrainingModule["forRoles"] = ["owner", "admin", "producer"];
const ADMINS: TrainingModule["forRoles"] = ["owner", "admin"];

export const PASS_MARK = 80;

export const TRAINING: TrainingModule[] = [
  {
    key: "welcome",
    title: "Your Enterprise workspace",
    summary: "Where everything lives, and what your role lets you do.",
    minutes: 4,
    forRoles: EVERYONE,
    lessons: [
      {
        key: "welcome.tour",
        title: "A tour of the workspace",
        body: [
          "Everything for your clients is under Enterprise in the side panel. Its pages are listed under it while you're in the workspace.",
          "- Overview: security at the top, then your clients, the agents and recent imports.",
          "- Clients: one workspace per client or brand, with its files, Studio projects, Campaigns, Decision Layer runs and client links.",
          "- Library, Import, Agents and Audit: every file you bring in, tagged, scored and checked around the clock.",
          "- Approvals, Client links, Reports, Team, Activity log, Training and Settings.",
          "The Remix Studio and Campaigns, under Create in the side panel, work for the workspace too: what you make there is the workspace's, paid from its credits.",
        ],
        action: { label: "Open the overview", href: "/agency" },
      },
      {
        key: "welcome.roles",
        title: "Roles: who can do what",
        body: [
          "- Owner and Admins: everything, including the team, API keys, security and settings.",
          "- Producers: import and organize files, share with clients, work in the Remix Studio and Campaigns, send work for approval.",
          "- Reviewers: see everything, approve or ask for changes. They can't change files.",
          "- Viewers: see the workspace and change nothing.",
          "Anyone can also be limited to some clients. They then see those clients' workspaces, files and approvals only.",
        ],
        action: { label: "See your team", href: "/agency/team" },
      },
    ],
    quiz: [
      { question: "Where do a client's files, Studio projects and campaigns come together?", options: ["The Library page", "The client's page under Clients", "The Activity log"], answer: 1, why: "Each client has one workspace that holds all of its work." },
      { question: "Which role can approve work but not change files?", options: ["Producer", "Reviewer", "Viewer"], answer: 1, why: "Reviewers see everything and decide approvals; they can't change files." },
      { question: "You make a video in the Remix Studio while working in the workspace. Whose credits pay for it?", options: ["Yours", "The workspace's", "Nobody's: it's free"], answer: 1, why: "Work made for the workspace belongs to it and uses its credits." },
    ],
  },
  {
    key: "security",
    title: "Security basics",
    summary: "Two-step sign-in, company sign-in, sharing safely and the activity log.",
    minutes: 6,
    forRoles: EVERYONE,
    lessons: [
      {
        key: "security.signin",
        title: "Sign in safely",
        body: [
          "Turn on two-step sign-in for your own account: a code from an authenticator app on top of your password. Admins can require it for everyone.",
          "If your company uses Okta, Microsoft Entra ID or Google Workspace, admins can set up company sign-in (SSO). When it's required, you sign in with your company account, and someone IT switches off can't sign in again.",
          "Lost a laptop or used a shared computer? Sign out everywhere from the Security page.",
        ],
        action: { label: "Set up two-step sign-in", href: "/agency/security#two-step" },
      },
      {
        key: "security.sharing",
        title: "Sharing with clients without leaking work",
        body: [
          "Share through client links, never by downloading and emailing files. A link can have a password and an expiry, and downloads can stay off.",
          "Every view and download is logged, and a link can be revoked at once.",
          "Your workspace is private: nothing in it is published anywhere. Work leaves it only through the client links your team makes.",
        ],
        action: { label: "See your client links", href: "/agency/collections" },
      },
      {
        key: "security.log",
        title: "The activity log",
        body: [
          "Every change in the workspace is recorded: who, what, when and for which client. That covers people, API keys, client links and KAIZORA's own agents.",
          "Nobody can edit or delete it, KAIZORA included. Admins can filter it and export it as CSV for an audit.",
        ],
        action: { label: "Open the activity log", href: "/agency/activity" },
      },
    ],
    quiz: [
      { question: "What's the safest way to send a client a set of files?", options: ["Download them and email a zip", "A client link with a password and an expiry", "Post them in a shared drive anyone can open"], answer: 1, why: "Client links are private, can expire and be revoked, and every view is logged." },
      { question: "Who can edit the activity log?", options: ["Admins", "The owner", "Nobody"], answer: 2, why: "The log is append-only: nobody can change or delete it." },
      { question: "How does work leave your workspace?", options: ["It's published automatically when it scores well", "Only through client links your team makes", "Any teammate can make it public"], answer: 1, why: "The workspace is private; client links are the way out, and each one is logged." },
    ],
  },
  {
    key: "clients",
    title: "Clients and brand kits",
    summary: "Give each client a workspace and a brand kit the agents follow.",
    minutes: 5,
    forRoles: MAKERS,
    lessons: [
      {
        key: "clients.create",
        title: "Add a client",
        body: [
          "Add a client or brand on the Clients page. Clients named in your imports or folder names (Acme / Summer Launch / Reels) appear on their own.",
          "Renaming a client renames it everywhere: its files, projects, Decision Layer runs, client links and API key limits. Renaming it to another client's name merges the two.",
        ],
        action: { label: "Open Clients", href: "/agency/clients" },
      },
      {
        key: "clients.kit",
        title: "The brand kit",
        body: [
          "A brand kit is the client's logo, colors, fonts and guidelines: what must and must never appear.",
          "The Remix Studio agent and Enhance follow it on every project filed under the client. The Campaigns brief agent writes briefs to it, and the Decision Layer checks work against it when you run it from the client's page.",
        ],
        action: { label: "Add a brand kit", href: "/agency/clients" },
      },
      {
        key: "clients.filing",
        title: "Filing work under a client",
        body: [
          "On a client's page, Add existing files Studio projects, Decision Layer runs and client links under it. Take out removes them from the client without deleting anything.",
          "Library files get their client in the library: select them, then Set client. The campaign chips at the top of a client's page show one campaign at a time.",
        ],
      },
    ],
    quiz: [
      { question: "You rename a client from Acme to Acme Foods. What happens to its files?", options: ["They lose their client", "They follow the new name", "They're copied"], answer: 1, why: "A rename updates every file, project, run, link and key limit at once." },
      { question: "Which agents follow a client's brand kit?", options: ["Only the Decision Layer", "The Studio agent, Enhance, the Campaigns brief agent and the Decision Layer run from the client", "None until it's approved"], answer: 1, why: "The kit is given to each of them for that client's work." },
      { question: "What does Take out do to a Studio project?", options: ["Deletes it", "Removes it from the client, keeping it", "Moves it to the trash for 30 days"], answer: 1, why: "Nothing is deleted: the project just isn't filed under that client any more." },
    ],
  },
  {
    key: "library",
    title: "Import and organize the library",
    summary: "Bring files in, and let the agents tag, score and check them.",
    minutes: 5,
    forRoles: MAKERS,
    lessons: [
      {
        key: "library.import",
        title: "Import files",
        body: [
          "Upload folders or zip archives (uploads resume if the connection drops), or connect Google Drive, Dropbox, an S3 bucket or Figma.",
          "Name the client and campaign on the import and every file gets them. Choose Keep private for NDA work.",
          "Figma: each top-level frame of a file comes in as a PNG.",
        ],
        action: { label: "Import files", href: "/agency/import" },
      },
      {
        key: "library.agents",
        title: "What the agents do",
        body: [
          "- Tagging: content type, style and subject, format (9:16, 4K…), client and campaign from folder names.",
          "- Usage rights: faces, minors, logos, music, watermarks and personal data are flagged. Check them before a file goes to a client.",
          "- Decision Layer: a 0–100 readiness score on six axes for every file.",
          "- Audit: around the clock, broken, cut-off or unplayable files are found and repaired, keeping the original.",
        ],
        action: { label: "Watch the agents", href: "/agency/agents" },
      },
    ],
    quiz: [
      { question: "A file has a usage-rights flag (a face, a logo, music). What should you do?", options: ["Nothing: flags are cosmetic", "Check the rights before it goes to a client", "Delete it at once"], answer: 1, why: "A flag means something in the file may need permission before it's used." },
      { question: "Your upload stopped halfway. What now?", options: ["Start again from scratch", "Choose the same files again: it resumes", "Email support"], answer: 1, why: "Uploads are resumable." },
    ],
  },
  {
    key: "decision",
    title: "Reading the Decision Layer",
    summary: "What the score means, and how to use it for a client.",
    minutes: 4,
    forRoles: EVERYONE,
    lessons: [
      {
        key: "decision.score",
        title: "The score and its axes",
        body: [
          "Every file gets a readiness score out of 100, built from six axes, with its biggest weakness and the next step to fix it.",
          "- 80 and up: ready.",
          "- 60 to 79: close; usually one fix away.",
          "- Under 60: not yet.",
        ],
        action: { label: "See scores in the library", href: "/agency/library?sort=score" },
      },
      {
        key: "decision.client",
        title: "Runs for a client",
        body: [
          "Start a Decision Layer run from a client's page and it's filed under that client, paid by the workspace, and checked against the client's brand kit.",
          "Runs made elsewhere can be filed later with File a run.",
        ],
        action: { label: "Open Clients", href: "/agency/clients" },
      },
    ],
    quiz: [
      { question: "A file scores 72. What does that mean?", options: ["Ready to publish", "Close: usually one fix away", "Not usable"], answer: 1, why: "60–79 is close." },
      { question: "How do you get a Decision Layer run checked against a client's brand kit?", options: ["Start it from the client's page", "Email the kit to support", "It can't be done"], answer: 0, why: "Runs started from a client carry its brand kit." },
    ],
  },
  {
    key: "studio",
    title: "The Remix Studio for client work",
    summary: "On-brand projects, multi-shot edits and localization.",
    minutes: 5,
    forRoles: MAKERS,
    lessons: [
      {
        key: "studio.project",
        title: "Start a project for a client",
        body: [
          "On a client's page, New Studio project opens the Studio with a project already filed under the client, so the agent follows its brand kit from the first message.",
          "Ask the agent for versions: three different opening hooks, two scene variations. Save the best to the library to score and compare them.",
        ],
        action: { label: "Open Clients", href: "/agency/clients" },
      },
      {
        key: "studio.sequence",
        title: "Join clips into a longer video",
        body: [
          "Each generation in the Remix Studio makes one short clip. Once a project has two or more videos, press Join clips under Versions in the Studio, click the clips in the order they should play, and press Join clips. The longer video comes back to the project as a new version.",
        ],
      },
      {
        key: "studio.localize",
        title: "Localize a whole campaign",
        body: [
          "On a client's page, Localize dubs every Studio result of the client (or the campaign you're looking at) into the languages you choose, in one go: 18 languages, priced per started minute, as in the Studio.",
          "Check each translation before publishing: lips aren't re-synced.",
        ],
      },
    ],
    quiz: [
      { question: "How do you make one longer piece from several short clips?", options: ["It's not possible", "Make the clips, then Join clips under Versions in the Studio", "Ask support"], answer: 1, why: "Join clips puts a project's videos together into one longer video." },
      { question: "What does Localize do?", options: ["Translates captions only", "Dubs every result of the client or campaign into the chosen languages", "Changes the brand kit's language"], answer: 1, why: "It runs the Studio's dubbing over the whole set." },
    ],
  },
  {
    key: "approvals",
    title: "Approvals and client review",
    summary: "Steps, decisions, and what the client sees.",
    minutes: 5,
    forRoles: EVERYONE,
    lessons: [
      {
        key: "approvals.send",
        title: "Send work for approval",
        body: [
          "In the library, select files and choose Send for approval. They go through the client's steps (or the workspace's), one after another, for example Creative lead → Client → Legal.",
          "Everyone who decides the current step is notified. Approved files show Approved in the library.",
        ],
        action: { label: "Open Approvals", href: "/agency/approvals" },
      },
      {
        key: "approvals.decide",
        title: "Decide a step",
        body: [
          "Approve, or ask for changes with a note saying what should change. Nobody approves work they sent themselves.",
          "After changes, the sender sends it back and it returns to the step that asked.",
        ],
      },
      {
        key: "approvals.client",
        title: "The client's review",
        body: [
          "When an approval reaches a client step, a private review link is made. Copy it from the approval and send it to the client.",
          "Without an account, the client leaves notes on each file, then approves the set or asks for changes. Their decision moves the approval on, and you're notified.",
        ],
      },
    ],
    quiz: [
      { question: "You sent files for approval. Can you approve them yourself at a team step?", options: ["Yes", "No, someone else decides", "Only on Fridays"], answer: 1, why: "Four eyes: the sender doesn't decide their own submission (the owner of a one-person workspace may)." },
      { question: "How does a client approve?", options: ["They need a KAIZORA account", "On their private review link", "By email reply"], answer: 1, why: "Client steps are decided on the review link, no account needed." },
      { question: "A reviewer asks for changes. After you fix them, where does it go?", options: ["Back to the first step", "Back to the step that asked", "Straight to approved"], answer: 1, why: "It returns to the step that asked for the changes." },
    ],
  },
  {
    key: "campaigns",
    title: "Campaigns and performance",
    summary: "Briefs, creators, posting, and learning from results.",
    minutes: 4,
    forRoles: MAKERS,
    lessons: [
      {
        key: "campaigns.run",
        title: "Run a campaign for a client",
        body: [
          "From a client's page, New campaign picks the client for you. The brief agent writes in the client's voice and follows its brand kit.",
          "Approved deliveries are filed in the client's library automatically.",
        ],
        action: { label: "Open Clients", href: "/agency/clients" },
      },
      {
        key: "campaigns.performance",
        title: "Learn from what performed",
        body: [
          "Posted pieces show their views, likes, comments and shares, as far as each platform's permissions allow. The brief agent reads the client's best posts so new briefs lean toward what worked.",
          "Creative tests put versions side by side, by Decision Layer score or by views and engagement, and record the winner.",
        ],
      },
    ],
    quiz: [
      { question: "Where do a campaign's approved deliveries end up?", options: ["Only in the campaign", "In the client's library", "In your downloads"], answer: 1, why: "Deliveries are filed in the library under the client and campaign." },
      { question: "What does the brief agent learn from?", options: ["Nothing", "The client's best-performing posts", "Other clients' posts"], answer: 1, why: "It reads this client's best posts, never another client's." },
    ],
  },
  {
    key: "reports",
    title: "Reports",
    summary: "Output, spend and turnaround by client and campaign.",
    minutes: 3,
    forRoles: ["owner", "admin", "producer", "reviewer"],
    lessons: [
      {
        key: "reports.read",
        title: "Read and export a report",
        body: [
          "Reports show, for any period: files added and their scores, Studio results and credits, Decision Layer runs, Campaigns spend and deliveries, average turnaround, approvals and how long they took, and client comments, by client and campaign.",
          "Agent chat, Enhance and Studio tools are charged to the account rather than a project, so they're shown apart. Export any report as CSV.",
        ],
        action: { label: "Open Reports", href: "/agency/reports" },
      },
    ],
    quiz: [
      { question: "Can you see what a single campaign cost?", options: ["No", "Yes: open its client in Reports", "Only the owner can"], answer: 1, why: "Reports break each client down by campaign." },
    ],
  },
  {
    key: "admin",
    title: "Running the workspace",
    summary: "Team, seats, sign-in policies, API keys and agents.",
    minutes: 6,
    forRoles: ADMINS,
    lessons: [
      {
        key: "admin.team",
        title: "Invite and manage people",
        body: [
          "Invite people by email with a role and, if needed, a client limit. The invite link works only for the invited address, for 14 days.",
          "Seats count active people and open invites. Remove someone and their access ends at once. Limit invites to your company's domains on the Security page.",
        ],
        action: { label: "Open Team", href: "/agency/team" },
      },
      {
        key: "admin.policies",
        title: "Sign-in policies",
        body: [
          "Require two-step sign-in for everyone (set it up for yourself first). Ask for company sign-in (SSO) with your identity provider's SAML metadata, then require it for teammates. The owner keeps their own sign-in as a way in.",
        ],
        action: { label: "Open Security", href: "/agency/security" },
      },
      {
        key: "admin.keys",
        title: "API keys and your own agents",
        body: [
          "Your agents (Claude, ChatGPT or your own) reach the workspace over MCP or the command line with an API key. Give each key only the scopes it needs, and limit it to some clients where you can.",
          "Agents can read clients, Decision Layer runs, approvals and campaigns, search the library and work in the Remix Studio. Creating and revoking keys is in the activity log, and each key shows when it was last used.",
        ],
        action: { label: "Manage keys", href: "/connections#api" },
      },
    ],
    quiz: [
      { question: "A freelancer should only see one client. What do you do?", options: ["Make them an Admin", "Invite them with a client limit", "Share your password"], answer: 1, why: "A client limit narrows everything they can see to those clients." },
      { question: "Before requiring two-step sign-in for everyone, you must…", options: ["Set it up and verify it yourself", "Email everyone", "Remove every API key"], answer: 0, why: "So you can't lock yourself out." },
      { question: "An API key should get…", options: ["Every scope, to be safe", "Only the scopes it needs", "The owner's password"], answer: 1, why: "Least privilege: only what the agent needs." },
    ],
  },
];

export const LESSON_KEYS = new Set(TRAINING.flatMap((m) => m.lessons.map((l) => l.key)));

export function findModule(key: string): TrainingModule | null {
  return TRAINING.find((m) => m.key === key) ?? null;
}

/** A quiz, scored: the percentage right, and whether it passes. Answers out of range count as wrong. */
export function scoreQuiz(module: TrainingModule, answers: unknown): { score: number; passed: boolean; correct: boolean[] } {
  const given = Array.isArray(answers) ? answers : [];
  const correct = module.quiz.map((q, i) => given[i] === q.answer);
  const score = module.quiz.length ? Math.round((correct.filter(Boolean).length / module.quiz.length) * 100) : 100;
  return { score, passed: score >= PASS_MARK, correct };
}

/** The quiz as the page gets it: questions and options, never the answers. */
export function publicQuiz(module: TrainingModule) {
  return module.quiz.map(({ question, options }) => ({ question, options }));
}

/** A module is complete when every lesson is done and its quiz is passed. */
export function moduleProgress(module: TrainingModule, done: ReadonlySet<string>, quizScore: number | null) {
  const lessonsDone = module.lessons.filter((l) => done.has(l.key)).length;
  return {
    lessons_done: lessonsDone,
    lessons: module.lessons.length,
    quiz_score: quizScore,
    complete: lessonsDone === module.lessons.length && quizScore !== null && quizScore >= PASS_MARK,
  };
}
