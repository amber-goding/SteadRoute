import { createHmac } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { authenticatorCode } from "./rehearsal-prepare.js";
import { PARTICIPANT_C_DOC, SAGUARO_ID } from "./rehearsal.js";
import { ids } from "../../prisma/seed-data.js";

const workspaces = [
  { id: "participant", label: "Participant", start: "/participant", heading: "My workspace" },
  { id: "editor", label: "Provider", start: "/provider", heading: "Program workspace" },
  // The Saguaro queue itself: once the COIII may also manage participant permissions (the application example),
  // /professional offers a choice instead of opening the queue.
  { id: "coiii", label: "DOC workstation", start: `/staff/queue/${SAGUARO_ID}`, heading: "Facility work queue" },
  { id: "reviewer", label: "Reviewer", start: "/provider/form-reviews", heading: "Application form review" },
  // The Canyon Path intake account (an ordinary INTAKE_STAFF assignment, enrolled by the preview's fifth step): its Inbox.
  // Without that permission the page is refused, whoever asks.
  { id: "intake", label: "Intake", start: `/provider/programs/${ids.programs.canyon}/inbox`, heading: "Intake inbox" },
];

export async function postForm(request, origin, path, fields, page = path) {
  const source = await request.get(origin + page, { maxRedirects: 0 });
  const blocks = (await source.text()).match(/<form\b[^>]*>[\s\S]*?<\/form>/g) ?? [];
  const form = blocks.find((block) => block.split(">")[0].includes(`action="${path}"`));
  const csrf = form?.match(/name="csrf" value="([^"]+)"/)?.[1];
  await source.dispose();
  if (source.status() !== 200 || (!csrf && path !== "/workstation/authorize")) throw new Error("Form unavailable");
  return request.post(origin + path, { form: { ...(csrf && { csrf }), ...fields }, maxRedirects: 0 });
}

export async function statusOf(response) {
  const status = response.status();
  await response.dispose();
  return status;
}

export async function signInProfessional(context, origin, person, setupKey) {
  const response = await postForm(context.request, origin, "/professional/sign-in", {
    email: person.email, password: person.password,
  });
  const next = response.headers().location;
  if (await statusOf(response) !== 303 || next !== (setupKey ? "/professional/factor" : "/professional")) {
    throw new Error("Professional sign-in unavailable");
  }
  if (!setupKey) return;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = 30000 - (Date.now() % 30000);
    if (attempt || remaining < 3000) await delay(remaining + 250);
    const status = await statusOf(await postForm(context.request, origin, "/professional/factor", {
      method: "authenticator", code: authenticatorCode(setupKey),
    }));
    if (status === 303) return;
    if (status !== 401) break;
  }
  throw new Error("Authenticator sign-in unavailable");
}

export async function signInParticipant(context, workstation, urls, state) {
  // Stable within this launcher-owned fictional database. No additional credential file is needed.
  const password = "sr-" + createHmac("sha256", state.mfaKey).update("workspace-preview-participant").digest("base64url");
  const signIn = `/participant/sign-in/${SAGUARO_ID}`;
  const login = () => postForm(context.request, urls.web, signIn, { docNumber: PARTICIPANT_C_DOC, password });
  if (await statusOf(await login()) === 303) return;

  const staffPage = `/staff/participant-access/${SAGUARO_ID}`;
  const issuance = await postForm(workstation.request, urls.doc, staffPage + "/codes", {
    docNumber: PARTICIPANT_C_DOC, purpose: "ACTIVATION", identityVerified: "yes",
  }, staffPage);
  const code = (await issuance.text()).match(/id="issued-code">([^<]+)</)?.[1];
  if (await statusOf(issuance) !== 200 || !code) throw new Error("Fictional participant activation unavailable");
  const activation = await postForm(context.request, urls.web, `/participant/activate/${SAGUARO_ID}`, {
    docNumber: PARTICIPANT_C_DOC, code, password, confirmation: password,
  });
  const activated = (await activation.text()).includes("Participant account activated");
  if (await statusOf(activation) !== 200 || !activated || await statusOf(await login()) !== 303) {
    throw new Error("Fictional participant sign-in unavailable");
  }
}

// The only pages with the controls belong to this launcher's browser. The application routes do not change.
function addWorkspaceControls({ items, current, allowedOrigin, landing }) {
  if (window.top !== window || (allowedOrigin && location.origin !== allowedOrigin)) return;
  function render() {
    if (!document.body || document.getElementById("preview-workspaces")) return;
    const bar = document.createElement("nav");
    bar.id = "preview-workspaces";
    bar.setAttribute("aria-label", "Demo workspaces");
    Object.assign(bar.style, {
      position: "sticky", top: "0", zIndex: "100", background: "#151a36", color: "#f1f2fa", borderBottom: "1px solid #272e55",
      padding: "12px 16px", display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center",
      font: "600 15px system-ui, sans-serif",
    });
    const title = document.createElement("span");
    title.textContent = "SteadRoute preview";
    title.style.marginRight = "10px";
    bar.append(title);
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    for (const { id, label } of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      Object.assign(button.style, {
        font: "inherit", color: "#0c0f1f", background: id === current ? "#9b8cff" : "#f1f2fa",
        padding: "8px 12px", border: "1px solid transparent", borderRadius: "10px", cursor: "pointer",
      });
      if (id === current) button.setAttribute("aria-current", "true");
      button.addEventListener("click", async () => {
        status.textContent = `Opening ${label}…`;
        try {
          const opened = await window.steadrouteOpenWorkspace(id);
          status.textContent = opened ? "" : `Couldn't open ${label}. Try again.`;
        } catch {
          status.textContent = `Couldn't open ${label}. Try again.`;
        }
      });
      bar.append(button);
    }
    bar.append(status);
    document.body.prepend(bar);
  }
  if (landing || document.readyState !== "loading") render();
  else document.addEventListener("DOMContentLoaded", render, { once: true });
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// `prepare(api)` runs once the workspace contexts exist and before any window opens, so it never races a click. It gets
// { context(id), workstation(), newContext() } and returns { ready, message } for the overview page (or nothing).
export async function openWorkspaceBrowser({ urls, state, headless = false, prepare = null }) {
  const browser = await chromium.launch({ channel: "chrome", headless });
  const contexts = new Map();
  const pending = new Map();
  const items = [{ id: "overview", label: "Overview" }, ...workspaces.map(({ id, label }) => ({ id, label }))];
  let workstationSignIn;

  async function workstation() {
    workstationSignIn ??= prepareWorkstation();
    try { return await workstationSignIn; } finally { workstationSignIn = null; }
  }

  async function prepareWorkstation() {
    const entry = contexts.get("coiii");
    const request = entry.context.request;
    const queue = await request.get(urls.doc + "/professional");
    const working = (await queue.text()).includes("Facility work queue");
    await queue.dispose();
    if (!working) {
      const status = await statusOf(await postForm(request, urls.doc, "/workstation/authorize", {
        secret: state.workstationSecret,
      }, "/workstation"));
      if (status !== 303) throw new Error("Fictional workstation unavailable");
      await signInProfessional(entry.context, urls.doc, state.people.coiii);
    }
    return entry.context;
  }

  async function open(id) {
    const entry = contexts.get(id);
    if (!entry) return false;
    if (pending.has(id)) return pending.get(id);
    if (entry.page && !entry.page.isClosed()) {
      // Preserve the page and any unsaved inputs when moving between workspaces.
      const pathname = new URL(entry.page.url()).pathname;
      if (id === "overview" || !/\/(?:sign-in|signed-out)(?:\/|$)/.test(pathname)) {
        await entry.page.bringToFront();
        return true;
      }
      await entry.page.close();
    }
    const work = (async () => {
      try {
        const { context, start, origin } = entry;
        if (id === "coiii") await workstation();
        else if (id === "participant") await signInParticipant(context, await workstation(), urls, state);
        else await signInProfessional(context, origin, state.people[id], state.people[id].setupKey);
        const page = await context.newPage();
        try {
          await page.goto(origin + start);
          await page.getByRole("heading", { name: entry.heading }).first().waitFor({ timeout: 10000 });
          entry.page = page;
          page.on("close", () => {
            entry.page = null;
          });
          await page.bringToFront();
          return true;
        } catch {
          await page.close().catch(() => {});
          return false;
        }
      } catch {
        return false;
      }
    })();
    pending.set(id, work);
    try { return await work; } finally { pending.delete(id); }
  }

  try {
    for (const item of workspaces) {
      const origin = item.id === "coiii" ? urls.doc : urls.web;
      const context = await browser.newContext({ viewport: null });
      await context.exposeBinding("steadrouteOpenWorkspace", ({ page, frame }, id) =>
        frame === page.mainFrame() && new URL(frame.url()).origin === origin ? open(id) : false);
      await context.addInitScript(addWorkspaceControls, { items, current: item.id, allowedOrigin: origin });
      contexts.set(item.id, { ...item, origin, context, page: null });
    }
    const example = prepare ? await prepare({
      context: (id) => contexts.get(id).context, workstation, newContext: () => browser.newContext({ viewport: null }),
    }) : null;
    const home = await browser.newPage({ viewport: null });
    contexts.set("overview", { page: home });
    await home.exposeBinding("steadrouteOpenWorkspace", ({ page, frame }, id) =>
      page === home && frame === home.mainFrame() && frame.url() === "about:blank" ? open(id) : false);
    await home.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SteadRoute preview</title></head>
<body style="margin:0;background:#0c0f1f;color:#f1f2fa;font:18px system-ui,sans-serif">
<main style="max-width:680px;margin:10vh auto;padding:24px">
<h1>Explore SteadRoute</h1>
<p>Choose a workspace above. The first visit signs in with a fictional account. Keep this window open while you explore.</p>
<p>To see the new application form, choose <strong>Provider</strong>, then <strong>Listing responsibilities</strong> and <strong>Application form</strong>.</p>
<h2>Try an application draft</h2>
${example ? `<p id="example-status">${escapeHtml(example.message)}</p>` : ""}
<ol>
<li>Choose <strong>Participant</strong>, open <strong>Find housing</strong> in the header, enter <strong>86442</strong> and choose <strong>Find housing</strong> under the search fields.</li>
<li>Open <strong>Canyon Path Residence</strong> and choose <strong>Start application</strong> under Questions and applications.</li>
<li>Read the questions, choose <strong>Start application</strong>, answer some of them and choose <strong>Save draft</strong>. Required questions can stay blank.</li>
<li>Go back to <strong>My workspace</strong>: the draft is under <strong>My applications</strong>. Choose <strong>Continue application</strong> to resume it.</li>
</ol>
<h2>Try Your information and the review</h2>
<ol>
<li>As the <strong>Participant</strong>, in <strong>My workspace</strong>, choose <strong>Update planning information</strong>. Fill in a few fields and choose <strong>Save planning information</strong>. The release date is shown as recorded by staff and can't be changed there.</li>
<li>Choose <strong>Back to my workspace</strong>, then <strong>Continue application</strong>, then <strong>Review your information</strong>.</li>
<li>Tick <strong>Use my planning information instead</strong> for the fields you want, choose a release date option, and choose <strong>Save your information</strong>. Then tick <strong>I reviewed this information for this application</strong> and save again.</li>
<li>Choose <strong>Review application</strong> to see the program, form version, your information and your answers, with anything still missing.</li>
<li>Change your planning information again. The application's review still shows the values you saved in it.</li>
</ol>
<h2>Approve it, then submit it as the COIII</h2>
<ol>
<li>As the <strong>Participant</strong>, answer the required questions (the city and the move-in window) and choose <strong>Save draft</strong>. Confirm <strong>Your information</strong> and save it. Then choose <strong>Review application</strong>.</li>
<li>Tick <strong>I reviewed this recipient, my information and these answers, and I approve this version</strong> and choose <strong>Approve this version</strong>. The page is now locked and shows the original 24-hour deadline. <strong>Make changes</strong> withdraws the approval and lets you edit again.</li>
<li>Choose <strong>DOC workstation</strong>. Under <strong>Applications approved by participants</strong>, choose <strong>Open application submission step</strong>. The COIII sees the participant, the program and the form version, but not the answers.</li>
<li>Choose <strong>Submit for DOC review</strong>. The application then waits under <strong>Applications awaiting DOC review</strong>. Nothing is sent to the program.</li>
<li>Choose <strong>Participant</strong> and open <strong>My workspace</strong>: the application shows <strong>Awaiting DOC review</strong>.</li>
</ol>
<h2>Decide it as the application reviewer, then see the outcome</h2>
<p>The Saguaro supervisor already gave the preview's COIII <strong>application review authority</strong> on the coverage page. It is separate from question review authority.</p>
<ol>
<li>Choose <strong>DOC workstation</strong>. Under <strong>Applications awaiting DOC review</strong>, choose <strong>Open application review</strong>. Opening it is logged. The page shows the exact recipient, form version, information and answers, and no way to edit them.</li>
<li>Choose <strong>Return for correction</strong> under <strong>Outcome</strong>, write a reason, tick the confirmation and choose <strong>Record review decision</strong>. (<strong>Approve for delivery</strong> and <strong>Reject</strong> work the same way; returning or rejecting sends nothing to the program.)</li>
<li>Choose <strong>Participant</strong> and open <strong>My workspace</strong>: the application shows <strong>Returned for correction</strong> and the reason. Choose <strong>Open application to correct it</strong>, then <strong>Start a correction</strong>. The earlier version stays as it was, with its decision.</li>
<li>Edit the new draft, confirm <strong>Your information</strong> again, choose <strong>Review application</strong>, tick the confirmation and choose <strong>Approve this version</strong>. This is a fresh approval with a new 24-hour window.</li>
<li>As the COIII, submit it again under <strong>Applications approved by participants</strong>. It appears as a <strong>Corrected version</strong> with a new review clock. Open it, choose <strong>Approve for delivery</strong> with a reason and record it.</li>
<li>As the <strong>Participant</strong>, the application shows <strong>Delivered · Awaiting the program's acknowledgment</strong> with the delivery time. Approval in DOC review, delivery and acknowledgment are three separate steps.</li>
</ol>
<h2>Receive it as the program's intake staff, then see the status update</h2>
<p>The approval above delivers the exact approved version to Canyon Path Residence's inbox. The <strong>Intake</strong> account is an ordinary intake assignment; a manager or editor alone can't open the Inbox.</p>
<ol>
<li>Choose <strong>Intake</strong>. The <strong>Inbox</strong> lists <strong>Applications</strong> and <strong>Questions</strong> separately, with counts. The delivered application shows <strong>Awaiting acknowledgment</strong>.</li>
<li>Choose <strong>Open delivered application</strong>. You see only the delivered version: the information the participant confirmed and the answers. Opening it is logged.</li>
<li>Choose <strong>Acknowledge receipt</strong>. This records the time the program received it. It is not a reply, an admission decision or an offer.</li>
<li>Choose <strong>Participant</strong> and open <strong>My workspace</strong>: the application shows <strong>Delivered · Program acknowledged receipt</strong> with both times. Choose <strong>DOC workstation</strong> to see the same status.</li>
<li>In <strong>Intake</strong>, reopen the delivered application. Select <strong>Offer</strong> under Response type. Expand Offer details, fill in conditions and arrival, write the terms, check the confirmation and choose <strong>Send for DOC review</strong>.</li>
<li>In the <strong>DOC workstation</strong> queue, refresh and choose <strong>Review response</strong>. Approve, give a reason, confirm and record.</li>
<li>In <strong>Participant</strong>, open My workspace, View application, then <strong>Proceed</strong>. Confirm and record the response.</li>
<li>In <strong>DOC workstation</strong>, refresh and choose <strong>Review offer response</strong>. Approve delivery to intake. Only after the fictional coordination steps, choose <strong>Coordinate placement</strong>. Record transportation as Pending and check My workspace for the next step.</li>
</ol>
<p>Everything is fictional and nothing is sent to anyone.</p>
</main></body></html>`);
    await home.evaluate(addWorkspaceControls, { items, current: "overview", landing: true });
    home.once("close", () => browser.close().catch(() => {}));
    return { browser, open, home };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
