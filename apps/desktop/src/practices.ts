import { APP } from "./name.ts";

/** The ideas behind the methods, for the Learn page. */
export interface Practice {
  id: string;
  name: string;
  line: string;
  body: string;
  /** Where agent-rs does this for you. */
  here: string;
  /** Methods that show it, by id. */
  methods: string[];
  /** Show the first of them as a drawing: the idea is a shape. */
  draws?: boolean;
}

export const PRACTICES: Practice[] = [
  {
    id: "finish-line",
    name: "Give it a finish line",
    line: "An agent that can check its own work gets there. One that can't stops when it looks done.",
    body: "Say how you'll know it worked before the work starts: a test that passes, a page that loads in under a second, a render that matches the reference, a list of ten questions the write-up has to answer. Then the agent can try, look and fix without you.\n\n\"Make the header better\" has no finish line. \"The header fits one line at 380 px and the logo keeps 16 px of space\" has one.",
    here: "Every check stage gives a plain pass or fix. A fix goes back with the reasons attached.",
    methods: ["test-first", "until-done", "spec-first"],
  },
  {
    id: "context",
    name: "Treat context as a budget",
    line: "A long chat remembers everything, including the wrong turns.",
    body: "Everything said in a session stays in view and competes for attention: old plans, dead ends, a file it read an hour ago. Answers get vaguer long before the window is full.\n\nStart a new session when the kind of work changes, and hand over the result instead of the conversation. A page of spec beats forty messages about the spec.",
    here: "A stage either starts a new session or carries on in the last one, and each method says which. New sessions get what came out of the earlier stages, not the whole chat.",
    methods: ["spec-first", "explore-plan-build"],
  },
  {
    id: "brief",
    name: "Write a brief, not a wish",
    line: "What you want, where it lives, what's out of bounds, and what to hand back.",
    body: "Four lines do most of the work:\n\n- **Goal:** what's true when it's finished.\n- **Place:** the files, page or footage it's about.\n- **Limits:** what not to touch, and what you've already decided.\n- **Hand back:** the form of the answer, like a file path, a table or a yes or no.\n\nLeave out how to do it unless you mind how it's done.",
    here: "Your idea goes to every stage word for word, and each stage has its own brief you can read and change.",
    methods: ["campaign", "prototype"],
  },
  {
    id: "plan",
    name: "Agree the plan while it's cheap",
    line: "A wrong sentence takes seconds to fix. A wrong build takes an afternoon.",
    body: "Ask for a spec, a storyboard or a grey-box model first, and read it properly. That's the moment your judgement counts most, because everything after it copies the plan's mistakes.\n\nSkip it when you could describe the whole change in one sentence.",
    here: "Stages marked with your yes stop there. Ask for changes as often as you like before it goes on.",
    methods: ["spec-first", "video", "model-3d"],
  },
  {
    id: "fresh-eyes",
    name: "Let someone else check it",
    line: "Whoever made it reads what they meant. A new session reads what's there.",
    body: "Ask the session that wrote the code whether it's right and it will mostly say yes. A new one, given only the goal and the result, finds more. It finds more still when it has one job: security, the slow path, a customer who has never seen the product.\n\nTell it to judge the goal and not taste, or it will always find something.",
    here: "Check stages run in new sessions that can't change files, so a checker can't quietly fix and approve its own work.",
    methods: ["critics", "spec-first", "campaign"],
  },
  {
    id: "wide",
    name: "Go wide, then choose",
    line: "Three different tries teach you more than three edits of the first one.",
    body: "The first design an agent gives you is the average one. Ask for several with a real difference between them, like calm, loud and dense, and look at them side by side. Choosing is quick, and you often keep one part of a loser.\n\nThe same works for finding things out: several searchers with different angles, then one to compare them.",
    here: "A stage can have several angles. Each gets its own session, all at the same time, and you pick.",
    methods: ["takes", "campaign", "research", "data"],
  },
  {
    id: "loop",
    name: "Loop, with a limit",
    line: "Do, check, fix, again. And know when to stop.",
    body: "Big lists of small work suit a loop: take the next few items, do them, tick them off, check, repeat. Keep the list in a file, so a new session can pick it up where the last one stopped.\n\nAlways set a limit. If three rounds didn't fix it, a fourth rarely does. The goal is unclear or the approach is wrong, and that needs you.",
    here: "Each check has a number of rounds. When they run out it asks you instead of going on. The work can start each round with a new session. In the editor, **Loop until it's right** adds a check that sends work back, and a run shows how often it went round. Write \"keep going until\" in a message, and a line above it offers to build the loop for you.",
    methods: ["until-done", "critics"],
    draws: true,
  },
  {
    id: "harness",
    name: "Build the harness, not just the prompt",
    line: "The model does the thinking. The harness decides what it sees, what it may touch and when it's done.",
    body: "Harness is the word for everything around the model: the files it starts with, its tools, what it has to ask for, the tests it runs into, and the notes it leaves for the next session. When an agent keeps making the same mistake, the harness is usually the better place to fix it.\n\nThe words build on each other. **Prompt** is what you say. **Context** is everything it can see when you say it. **Harness** is the context plus tools, limits and checks. **Loop** is a harness that goes round until a check passes. **Graph** is several of those joined up.\n\nAsk three things. What does it know when it starts? What can't it do, even by accident? What tells it that it's wrong, other than you?",
    here: `Claude Code is the harness, and ${APP} adds to it. Each stage of a method can have its own model, effort, tools, skills, allowed commands and approval level, and a check it has to pass. Under **Model, tools and permissions** in the editor.`,
    methods: ["score-first", "test-first", "critics"],
  },
  {
    id: "graph",
    name: "Draw a graph when the work forks",
    line: "Paths, side-by-side work and joins. Worth it when the work has them, extra cost when it doesn't.",
    body: `A straight line of stages does the same thing every time. A graph adds three moves:\n\n- **Paths:** the result decides where it goes next, like a small fix or a full plan.\n- **Side by side:** stages that don't need each other run at the same time.\n- **Join:** the next stage waits for all of them, then sees everything.\n\nTwo sessions in one folder can write over each other's work. Give stages that run side by side their own copy of the project, and agree beforehand who changes what. A copy keeps them apart; it doesn't make their work fit.\n\nStart with one session and a good check. Add a fork only when you can say what each side does that the other can't. Every extra stage is another session to pay for, and more hand-overs where something can get lost.\n\nMake sure it can always end. Every loop needs a number of rounds, every choice needs a path for when nothing fits, and the whole run can have a cost limit.\n\nPeople also say graph for something else: a **knowledge graph**, which is notes and facts linked to each other so an agent can look things up. That's about what it knows. A graph of stages is about what it does next, and that's the kind ${APP} has.`,
    here: "Copy a method and switch the editor to **Graph**. Each stage is a node, and the lines say what follows what. Add a stage beside another, or another path from it, and drag from the dot on a node to join it to another. **Explain it step by step** says in words what the drawing does. A run lights up the path it took, and says why.",
    methods: ["right-size", "bug", "two-sides", "launch"],
    draws: true,
  },
  {
    id: "in-charge",
    name: "Choose where you stay in charge",
    line: "Be asked about the few things that matter, not about everything.",
    body: "Put your yes where a mistake is costly or a matter of taste: the spec, the look, the final cut. Let checks handle the rest. If you approve without reading, that stop is in the wrong place. Move it or turn it into a check.",
    here: "Runs that wait for you show under Needs you, and you can say \"approve the stage\" out loud. What a session may do to your files is still up to its approval level.",
    methods: ["takes", "video"],
  },
  {
    id: "measure",
    name: "Measure before you improve",
    line: "Without a score, every change feels like progress.",
    body: "For prompts, agents, search or anything fuzzy: collect twenty real examples, decide what a good answer is, and score what you have now. Change one thing and score it again. Keep a few examples aside that nobody tunes against, because it's easy to get good at the test and nothing else.",
    here: "Score it first does this from start to finish, with the unseen examples kept for the last check.",
    methods: ["score-first", "data"],
  },
  {
    id: "keep",
    name: "Write down what works",
    line: "When you've explained something twice, make it a file.",
    body: "Facts about a project go in its CLAUDE.md: how to run it, what never to touch. A way of doing one job goes in a skill. A way of working through several sessions, with stops and checks, is a method.\n\nKeep each one short, and delete what no longer changes anything.",
    here: "Copy any method and change it, or tell the main session how you work and it writes one for you. Save it with a project to share it, or export it as a Claude skill. When you keep asking for the same work, a line above the message box offers to make it a skill, and the Skills page is where you change or remove them.",
    methods: [],
  },
];
