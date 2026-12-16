import { StaffProblem, changed, denied, idPattern, reasonText, stateOf } from "../staff/common.js";
import { channelFields, channelSettings } from "../staff/channel-settings.js";
import { createRunner } from "../staff/transaction.js";
import { draftPage, draftSummary, everPublished, locationFor, saveDraft, startDraft } from "./listing-drafts.js";
import { recordProgram, setupOrganization, setupOrganizations } from "./program-setup.js";
import { discardDraft, lifecyclePanel, withdrawSubmission } from "./listing-lifecycle.js";
import { publish, requestChanges, reviewDetail, reviewQueue, submissionPanel, submitDraft } from "./listing-submissions.js";
import * as forms from "./application-forms.js";
import { acknowledgeInboxItem, inboxList, openInboxItem } from "./inbox.js";
import {
  PROVIDER_ROLES, PROVIDER_ROLE_LABELS, PARTICIPATION_BLOCKERS, coversProgram, coversScope, programRepresentatives, providerGrants, providerInteractions,
} from "./representation.js";

export { StaffProblem };

const MANAGER = "PROVIDER_MANAGER";
const EDITOR = "LISTING_EDITOR";
const INTAKE = "INTAKE_STAFF";
const DAY_MS = 24 * 60 * 60 * 1000;
const organizationName = (organization) => organization.publicName ?? organization.legalName;
const isReviewer = (actor) => actor.assignments.some((g) => g.permissionGroup === "DESIGNATED_REVIEWER" && g.scopeType === "PLATFORM");

const programFields = { id: true, name: true, organizationId: true, organization: { select: { publicName: true, legalName: true } } };
const latestChange = { orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 1, select: { id: true } };
const targetFields = {
  id: true, accountId: true, permissionGroup: true, scopeType: true, organizationId: true, programId: true, status: true,
  effectiveUntil: true,
  account: { select: { id: true, displayName: true, status: true, isFictional: true, category: true, emailVerifiedAt: true, activatedAt: true } },
  organization: { select: { status: true } },
  program: { select: { organizationId: true, organization: { select: { status: true } } } },
  changes: latestChange,
};

// The version a form was built from: the latest recorded change to the assignment, or "none". A change
// applies only if the assignment still has that latest change, so a stale form (even one whose status
// happens to look the same again) loses cleanly instead of overwriting a newer decision.
const versionOf = (assignment) => assignment.changes[0]?.id ?? "none";

// Provider workspaces scoped to explicit organization and program assignments (PRD sections 3 and 8).
// Every call re-reads the signed-in account inside a transaction and re-derives the actor's current,
// verified provider authority from the database (representation.js). Nothing from the browser names a
// scope: the URL names a candidate program or assignment and the service re-checks it. No applicant,
// draft, message or attachment content is read here, and none exists in this build for providers.
export function createProviderWorkspaces({ db, passwordOnlyAccount, requireWorkstationGrant = false, clock = () => new Date() }) {
  const { read, atomic } = createRunner({ db, passwordOnlyAccount, requireWorkstationGrant, clock });

  // Programs an actor's grants cover, with the roles held for each.
  async function programsFor(tx, grants) {
    const programIds = grants.filter((g) => g.scopeType === "PROGRAM").map((g) => g.programId);
    const organizationIds = grants.filter((g) => g.scopeType === "ORGANIZATION").map((g) => g.organizationId);
    if (!programIds.length && !organizationIds.length) return [];
    const programs = await tx.program.findMany({
      where: { OR: [{ id: { in: programIds } }, { organizationId: { in: organizationIds } }] },
      select: programFields, orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return programs.map((program) => ({
      id: program.id, name: program.name, organization: organizationName(program.organization), organizationId: program.organizationId,
      roles: PROVIDER_ROLES.filter((role) => grants.some((g) => g.permissionGroup === role && coversProgram(g, program))),
    })).filter((program) => program.roles.length);
  }

  // The program the URL names, if the actor currently holds `role` (or any provider role) for it.
  async function context(tx, actor, now, programId, role = null) {
    if (!idPattern.test(programId)) throw denied();
    const grants = await providerGrants(tx, actor.id, now);
    const program = await tx.program.findUnique({ where: { id: programId }, select: programFields });
    if (!program) throw denied();
    const roles = PROVIDER_ROLES.filter((r) => grants.some((g) => g.permissionGroup === r && coversProgram(g, program)));
    if (!roles.length || (role && !roles.includes(role))) throw denied();
    return { program, grants, roles };
  }

  const header = (program, roles, actor) => ({
    program: { id: program.id, name: program.name, organization: organizationName(program.organization) },
    roles: roles.map((r) => PROVIDER_ROLE_LABELS[r]), name: actor.displayName,
    sections: { listing: roles.includes(EDITOR), intake: roles.includes(INTAKE), inbox: roles.includes(INTAKE), colleagues: roles.includes(MANAGER) },
  });

  async function locations(tx, program, now) {
    const rows = await tx.programLocation.findMany({
      where: { programId: program.id }, orderBy: { id: "asc" },
      select: { id: true, participationStatus: true, ...channelFields, location: { select: { city: true, state: true } } },
    });
    const result = [];
    for (const row of rows) {
      const interactions = await providerInteractions(tx, row.id, now);
      // The two channels are shown as they are set (questions, applications); interactions are open only when one of them is
      // on as well as the derived conditions. Nothing here changes a setting.
      result.push({ id: row.id, city: row.location.city, state: row.location.state, participation: row.participationStatus,
        questions: row.inquiriesEnabled, applications: row.applicationsEnabled,
        channelRevision: row.channelRevision, inquiriesEnabled: row.inquiriesEnabled, applicationsEnabled: row.applicationsEnabled,
        available: interactions.available, blockers: interactions.blockers.map((key) => PARTICIPATION_BLOCKERS[key]), representatives: interactions.representatives });
    }
    return result;
  }

  const recentChanges = (tx, where) => tx.accessAssignmentChange.findMany({
    where: { assignment: where }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 10,
    select: {
      action: true, reason: true, occurredAt: true, actor: { select: { displayName: true } },
      assignment: { select: { permissionGroup: true, account: { select: { displayName: true } } } },
    },
  });

  return {
    // Only the programs where the account currently holds a verified provider assignment, and the reviewer
    // restoration page for a designated reviewer.
    async destinations(token) {
      return read(token, async (tx, actor, now) => {
        const grants = await providerGrants(tx, actor.id, now);
        const programs = await programsFor(tx, grants);
        return {
          programs: programs.map((p) => ({ id: p.id, name: p.name, organization: p.organization, roles: p.roles.map((r) => PROVIDER_ROLE_LABELS[r]) })),
          // Organizations this account may record a new program for (an organization-wide provider manager only).
          organizations: await setupOrganizations(tx, grants),
          restorations: isReviewer(actor),
        };
      });
    },

    saveChannels: channelSettings(atomic, false),
    async overview(token, programId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles, grants } = await context(tx, actor, now, programId);
        const where = await locations(tx, program, now);
        // An organization-wide manager of this program's organization may record another program for it.
        const addProgram = (await setupOrganizations(tx, grants)).find((o) => o.id === program.organizationId) ?? null;
        // Intake staff see how much is waiting in the inbox (counts only, no content, no access logged).
        const inbox = roles.includes(INTAKE) ? await inboxList(tx, program, now) : null;
        return { ...header(program, roles, actor), locations: where, manager: roles.includes(MANAGER), addProgram, inboxCounts: inbox && { applications: inbox.applications.awaiting, inquiries: inbox.inquiries.awaiting } };
      });
    },

    // Listing responsibilities: the published version, its freshness dates and whether a draft is open, for
    // listing editors only. Publication review, policy editors and forms are not built.
    async listing(token, programId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, EDITOR);
        const rows = await tx.programLocation.findMany({
          where: { programId: program.id }, orderBy: { id: "asc" },
          select: {
            id: true, location: { select: { city: true, state: true } },
            listingVersions: { where: { status: "PUBLISHED" }, take: 1, select: { versionNumber: true, listingType: true, publishedAt: true, lastValidConfirmationAt: true } },
          },
        });
        const listings = [];
        for (const row of rows) {
          const version = row.listingVersions[0] ?? null;
          const confirmed = version?.lastValidConfirmationAt ?? null;
          listings.push({
            id: row.id, city: row.location.city, state: row.location.state, draft: await draftSummary(tx, row.id), form: await forms.formSummary(tx, row.id),
            // Nothing published now and nothing ever published: an editor can start the location's first listing.
            neverPublished: !version && !(await everPublished(tx, row.id)),
            published: version && { number: version.versionNumber, providerManaged: version.listingType === "PROVIDER_MANAGED", confirmedAt: confirmed,
              requestAt: confirmed && new Date(+confirmed + 30 * DAY_MS), unpublishAt: confirmed && new Date(+confirmed + 60 * DAY_MS) },
          });
        }
        return { ...header(program, roles, actor), listings };
      });
    },

    // The draft page for one location: a listing editor for this program only, rechecked on every request.
    // Reading changes nothing.
    async draft(token, programId, locationId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, EDITOR);
        const location = await locationFor(tx, program, locationId);
        return { ...header(program, roles, actor), ...await draftPage(tx, location, now), ...await submissionPanel(tx, location, now), ...await lifecyclePanel(tx, location) };
      });
    },

    // Takes the exact submission in review back to an editable draft, and closes (discards) the exact open draft.
    // Both are a listing editor's explicit, confirmed action with a reason: authority, the draft or submission ID and
    // revision, and the state are all read again inside the transaction that writes. Neither publishes, reinstates,
    // refreshes a confirmation, or touches the published version, participation or the public catalog.
    async withdrawSubmission({ token, programId, locationId, draftId, submissionId, revision, body }) {
      return atomic(token, async (tx, actor, now) => {
        const { program } = await context(tx, actor, now, programId, EDITOR);
        return withdrawSubmission(tx, actor, await locationFor(tx, program, locationId), now, { draftId, submissionId, revision, body });
      });
    },

    async discardDraft({ token, programId, locationId, draftId, revision, body }) {
      return atomic(token, async (tx, actor, now) => {
        const { program } = await context(tx, actor, now, programId, EDITOR);
        return discardDraft(tx, actor, await locationFor(tx, program, locationId), now, { draftId, revision, body });
      });
    },

    // Submits the exact open draft (ID and revision) for publication review. Authority, the draft, its base
    // publication and its evidence are all read again inside this transaction.
    async submitDraft({ token, programId, locationId, draftId, revision, body }) {
      return atomic(token, async (tx, actor, now) => {
        const { program } = await context(tx, actor, now, programId, EDITOR);
        return submitDraft(tx, actor, await locationFor(tx, program, locationId), now, { draftId, revision, body });
      });
    },

    // Publication review is a designated reviewer's work (platform scope), rechecked on every read and decision.
    async reviews(token) {
      return read(token, async (tx, actor) => {
        if (!isReviewer(actor)) throw denied();
        return { name: actor.displayName, ...await reviewQueue(tx) };
      });
    },

    async review(token, versionId) {
      return read(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        if (!idPattern.test(versionId)) throw denied();
        return { name: actor.displayName, ...await reviewDetail(tx, actor, now, versionId.toLowerCase()) };
      });
    },

    async requestChanges({ token, versionId, submissionId, revision, reason }) {
      return atomic(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        return requestChanges(tx, actor, now, { versionId, submissionId, revision, reason });
      });
    },

    async publish({ token, versionId, submissionId, revision, body }) {
      return atomic(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        return publish(tx, actor, now, { versionId, submissionId, revision, body });
      });
    },

    // Starts the single draft from the published version. Authority is rechecked inside the transaction that
    // creates it; the published version, participation and public pages are not touched.
    // `kind` is "first" when the page offered a location's first listing, which starts with no base version and only while
    // nothing was ever published for the location; anything else starts a revision draft from the published version.
    async startDraft({ token, programId, locationId, kind }) {
      return atomic(token, async (tx, actor, now) => {
        const { program } = await context(tx, actor, now, programId, EDITOR);
        return startDraft(tx, actor, await locationFor(tx, program, locationId), now, kind === "first" ? "first" : "revision");
      });
    },

    // Recording a new program and its Arizona location: an organization-wide provider manager of an active, fictional
    // organization only. The URL names a candidate organization; the actor's current verified authority over it is read
    // again inside the transaction that writes. Nothing is published, and no channel is turned on.
    async programSetup(token, organizationId) {
      return read(token, async (tx, actor, now) => {
        const organization = await setupOrganization(tx, await providerGrants(tx, actor.id, now), organizationId);
        return { organization, name: actor.displayName };
      });
    },

    async recordProgram({ token, organizationId, body }) {
      return atomic(token, async (tx, actor, now) => {
        const organization = await setupOrganization(tx, await providerGrants(tx, actor.id, now), organizationId);
        return { ...await recordProgram(tx, actor, organization, body, now), organization: organization.name };
      });
    },

    // Saves proposed values to the open draft. Authority is rechecked inside the saving transaction, and the
    // draft's revision must still be the one the editor opened.
    async saveDraft({ token, programId, locationId, draftId, revision, body, resolving }) {
      return atomic(token, async (tx, actor, now) => {
        const { program } = await context(tx, actor, now, programId, EDITOR);
        return saveDraft(tx, actor, await locationFor(tx, program, locationId), now, { draftId, revision, body, resolving });
      });
    },

    // Application forms (PRD section 11, AC12): a listing editor for the program drafts, edits and submits one
    // program-location's form; authority, the location's program and the exact draft revision are read again inside
    // every transaction. Reading changes nothing.
    async form(token, programId, locationId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, EDITOR);
        return { ...header(program, roles, actor), ...await forms.formPage(tx, program, locationId) };
      });
    },
    async formQuestion(token, programId, locationId, questionId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, EDITOR);
        return { ...header(program, roles, actor), ...await forms.questionPage(tx, program, locationId, questionId) };
      });
    },
    async formVersion(token, programId, locationId, versionId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, EDITOR);
        return { ...header(program, roles, actor), ...await forms.formVersion(tx, program, locationId, versionId) };
      });
    },
    // One writer per action: "start", "add", "save", "remove", "move" or "submit", each with its own rules.
    async formAction(action, { token, programId, locationId, ...form }) {
      const perform = { start: forms.startForm, add: forms.addQuestion, save: forms.saveQuestion, remove: forms.removeQuestion, move: forms.moveQuestion, submit: forms.submitForm }[action];
      if (!perform) throw denied();
      return atomic(token, async (tx, actor, now) => {
        const { program } = await context(tx, actor, now, programId, EDITOR);
        return perform(tx, actor, program, locationId, now, form);
      });
    },

    // Form review is a designated reviewer's work (platform scope), rechecked on every read and decision. Nobody who
    // submitted or authored a version decides it.
    async formReviews(token) {
      return read(token, async (tx, actor) => {
        if (!isReviewer(actor)) throw denied();
        return { name: actor.displayName, ...await forms.reviewQueue(tx) };
      });
    },
    async formReview(token, versionId) {
      return read(token, async (tx, actor) => {
        if (!isReviewer(actor)) throw denied();
        return { name: actor.displayName, ...await forms.reviewDetail(tx, actor, versionId) };
      });
    },
    async returnForm({ token, ...form }) {
      return atomic(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        return forms.returnForm(tx, actor, now, form);
      });
    },
    async publishForm({ token, ...form }) {
      return atomic(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        return forms.publishForm(tx, actor, now, form);
      });
    },

    // Intake responsibilities: whether provider interactions are available for each location, and how much is waiting in
    // the inbox (counts only; the items are read, and the reading logged, in the inbox).
    async intake(token, programId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, INTAKE);
        const inbox = await inboxList(tx, program, now);
        return { ...header(program, roles, actor), locations: await locations(tx, program, now), items: [...inbox.applications.items, ...inbox.inquiries.items], inbox };
      });
    },

    // The intake inbox: applications and inquiries delivered to this program, kept apart with counts and statuses. Intake
    // access for this program is required on every read; manager or editor access alone is refused.
    async inbox(token, programId) {
      return read(token, async (tx, actor, now) => {
        const { program, roles } = await context(tx, actor, now, programId, INTAKE);
        return { ...header(program, roles, actor), inbox: await inboxList(tx, program, now) };
      });
    },

    // One delivered item, with the access logged. See src/provider/inbox.js for the order of locks and checks.
    async inboxItem(token, programId, itemId) {
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        const opened = await openInboxItem(tx, { token, programId, itemId, firstActor, firstNow, recheck, contextOf: (t, a, n, p) => context(t, a, n, p, INTAKE) });
        return { ...header(opened.program, opened.roles, opened.actor), replies: opened.replies ?? [], item: opened.item, content: opened.content, withheld: opened.withheld, canAcknowledge: !!opened.canAcknowledge };
      });
    },

    // The program's acknowledgment of receipt of one delivered item: once, with its time and who recorded it.
    async submitReply({ token, programId, itemId, reply }) {
      return atomic(token, (tx, firstActor, firstNow, recheck) =>
        acknowledgeInboxItem(tx, { reply: reply ?? {}, token, programId, itemId, firstActor, firstNow, recheck, contextOf: (t, a, n, p) => context(t, a, n, p, INTAKE) }));
    },
    async acknowledgeReceipt({ withdrawalStamp, token, programId, itemId }) {
      return atomic(token, (tx, firstActor, firstNow, recheck) =>
        acknowledgeInboxItem(tx, { withdrawalStamp, token, programId, itemId, firstActor, firstNow, recheck, contextOf: (t, a, n, p) => context(t, a, n, p, INTAKE) }));
    },

    // Colleague management for a manager: the provider assignments that cover this program.
    async colleagues(token, programId) {
      return read(token, async (tx, actor, now) => {
        const { program, grants, roles } = await context(tx, actor, now, programId, MANAGER);
        const scope = { OR: [{ scopeType: "PROGRAM", programId: program.id }, { scopeType: "ORGANIZATION", organizationId: program.organizationId }] };
        const rows = await tx.accessAssignment.findMany({
          where: { permissionGroup: { in: PROVIDER_ROLES }, status: { in: ["ACTIVE", "SUSPENDED"] }, account: { category: "PROFESSIONAL" }, ...scope },
          select: {
            ...targetFields, effectiveFrom: true, grantedAt: true, suspendedAt: true, suspensionReason: true,
            suspendedBy: { select: { displayName: true } },
          },
          orderBy: [{ account: { displayName: "asc" } }, { id: "asc" }],
        });
        const colleagues = rows.map((raw) => {
          const state = stateOf(raw, now);
          const self = raw.accountId === actor.id;
          const managerGrant = grants.some((g) => g.permissionGroup === MANAGER && coversScope(g, raw, raw.program?.organizationId));
          return {
            id: raw.id, name: raw.account.displayName, role: PROVIDER_ROLE_LABELS[raw.permissionGroup], self, state,
            scopeLabel: raw.scopeType === "ORGANIZATION" ? "Whole organization" : "This program",
            note: raw.status === "SUSPENDED" ? "Only a designated reviewer can restore this access." : null,
            grantedAt: raw.grantedAt, effectiveUntil: raw.effectiveUntil, suspendedAt: raw.suspendedAt,
            suspendedBy: raw.suspendedBy?.displayName ?? null, suspensionReason: raw.suspensionReason,
            accountNote: raw.account.status === "ACTIVE" ? null : "Account " + raw.account.status.toLowerCase(),
            canSuspend: managerGrant && !self && raw.status === "ACTIVE" && raw.account.isFictional,
            version: versionOf(raw),
          };
        });
        const representatives = (await programRepresentatives(tx, program, now)).length;
        return {
          ...header(program, roles, actor), colleagues, representatives,
          changes: await recentChanges(tx, { permissionGroup: { in: PROVIDER_ROLES }, ...scope }),
        };
      });
    },

    // A manager suspends a colleague within scope, immediately and with a reason. The target assignment, the
    // URL's program, the actor's own current authority over that scope and every account status are re-read
    // inside this transaction, so a stale page, a spoofed field or a concurrent change cannot widen it.
    async suspend({ token, programId, assignmentId, reason, version }) {
      if (!idPattern.test(assignmentId)) throw denied();
      return atomic(token, async (tx, actor, now) => {
        const { program, grants } = await context(tx, actor, now, programId, MANAGER);
        const target = await tx.accessAssignment.findUnique({ where: { id: assignmentId }, select: targetFields });
        const inScope = target && PROVIDER_ROLES.includes(target.permissionGroup) && target.account.isFictional && target.account.category === "PROFESSIONAL" &&
          coversProgram(target, program) &&
          grants.some((g) => g.permissionGroup === MANAGER && coversScope(g, target, target.program?.organizationId));
        // Nobody acts on their own assignment, whatever other authority they hold.
        if (!inScope || target.accountId === actor.id) throw denied();

        const text = reasonText(reason);
        if (!text) throw new StaffProblem("invalid", "Check the highlighted fields.", { reason: "Enter a reason of up to 500 characters on one line." });
        if (target.status !== "ACTIVE") throw changed("This assignment is no longer active.");
        if (version !== versionOf(target)) throw changed("This assignment changed after the page was loaded.");
        const { count } = await tx.accessAssignment.updateMany({
          where: { id: target.id, status: "ACTIVE" },
          data: { status: "SUSPENDED", suspendedAt: now, suspendedById: actor.id, suspensionReason: text },
        });
        if (count !== 1) throw changed();
        await tx.accessAssignmentChange.create({ data: {
          assignmentId: target.id, action: "SUSPENDED", actorId: actor.id, actorPermissionGroup: MANAGER, reason: text, authorityConfirmed: false, occurredAt: now,
        } });
        return { restored: false, name: target.account.displayName, role: PROVIDER_ROLE_LABELS[target.permissionGroup] };
      });
    },

    // Designated reviewers see every suspended provider assignment, the programs currently without an active
    // verified representative, and recent history. Nothing here carries applicant content.
    async restorations(token) {
      return read(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        const rows = await tx.accessAssignment.findMany({
          where: { permissionGroup: { in: PROVIDER_ROLES }, status: "SUSPENDED", account: { category: "PROFESSIONAL" } },
          select: {
            ...targetFields, grantedAt: true, suspendedAt: true, suspensionReason: true, suspendedBy: { select: { displayName: true } },
            organization: { select: { status: true, publicName: true, legalName: true } },
            program: { select: { name: true, organizationId: true, organization: { select: { status: true, publicName: true, legalName: true } } } },
          },
          orderBy: [{ suspendedAt: "asc" }, { id: "asc" }],
        });
        const suspended = rows.map((raw) => {
          const self = raw.accountId === actor.id;
          const organization = raw.organization ?? raw.program.organization;
          const blockers = [];
          if (raw.account.status !== "ACTIVE" || !raw.account.emailVerifiedAt || !raw.account.activatedAt) blockers.push("The account is not active.");
          if (organization.status !== "ACTIVE") blockers.push("The organization is not active.");
          if (raw.effectiveUntil && raw.effectiveUntil <= now) blockers.push("The assignment's effective period has ended; a new grant is needed.");
          if (self) blockers.push("You can't restore your own access.");
          return {
            id: raw.id, name: raw.account.displayName, role: PROVIDER_ROLE_LABELS[raw.permissionGroup], self,
            state: stateOf(raw, now), grantedAt: raw.grantedAt, effectiveUntil: raw.effectiveUntil,
            scopeLabel: raw.program ? raw.program.name : organizationName(organization) + " (whole organization)",
            note: blockers.length ? "Can't be restored yet: " + blockers.join(" ") : null,
            suspendedAt: raw.suspendedAt, suspendedBy: raw.suspendedBy?.displayName ?? null, suspensionReason: raw.suspensionReason,
            canRestore: blockers.length === 0 && raw.account.isFictional, version: versionOf(raw),
          };
        });
        const participating = await tx.program.findMany({
          where: { programLocations: { some: { participationStatus: "PARTICIPATING" } } }, select: programFields, orderBy: [{ name: "asc" }, { id: "asc" }],
        });
        const unrepresented = [];
        for (const program of participating) {
          if (!(await programRepresentatives(tx, program, now)).length) unrepresented.push({ id: program.id, name: program.name, organization: organizationName(program.organization) });
        }
        return {
          name: actor.displayName, suspended, unrepresented,
          changes: await recentChanges(tx, { permissionGroup: { in: PROVIDER_ROLES } }),
        };
      });
    },

    // Only a designated reviewer restores provider access, never the manager who suspended it, never the
    // suspended person, and never by invitation. Identity, scope, current authority and account status are
    // re-read here; a restoration cannot revive an expired grant.
    async restore({ token, assignmentId, reason, authorityConfirmed, version }) {
      if (!idPattern.test(assignmentId)) throw denied();
      return atomic(token, async (tx, actor, now) => {
        if (!isReviewer(actor)) throw denied();
        const target = await tx.accessAssignment.findUnique({
          where: { id: assignmentId },
          select: targetFields,
        });
        if (!target || !PROVIDER_ROLES.includes(target.permissionGroup) || !target.account.isFictional || target.account.category !== "PROFESSIONAL" ||
          target.accountId === actor.id) throw denied();

        const text = reasonText(reason);
        const fields = {};
        if (!text) fields.reason = "Enter a reason of up to 500 characters on one line.";
        if (authorityConfirmed !== true) fields.authority = "Confirm that you checked this person's current authority.";
        if (Object.keys(fields).length) throw new StaffProblem("invalid", "Check the highlighted fields.", fields);

        if (target.status !== "SUSPENDED") throw changed("This assignment is not suspended.");
        if (version !== versionOf(target)) throw changed("This suspension changed after the page was loaded.");
        const organization = target.organization ?? target.program.organization;
        if (target.account.status !== "ACTIVE" || !target.account.emailVerifiedAt || !target.account.activatedAt || organization.status !== "ACTIVE") {
          throw changed("Access can't be restored while the account or organization is not active.");
        }
        if (target.effectiveUntil && target.effectiveUntil <= now) throw changed("This assignment's effective period has ended. It needs a new grant.");
        const { count } = await tx.accessAssignment.updateMany({
          where: { id: target.id, status: "SUSPENDED" },
          data: { status: "ACTIVE", suspendedAt: null, suspendedById: null, suspensionReason: null },
        });
        if (count !== 1) throw changed();
        await tx.accessAssignmentChange.create({ data: {
          assignmentId: target.id, action: "RESTORED", actorId: actor.id, actorPermissionGroup: "DESIGNATED_REVIEWER",
          reason: text, authorityConfirmed: true, occurredAt: now,
        } });
        return { restored: true, name: target.account.displayName, role: PROVIDER_ROLE_LABELS[target.permissionGroup] };
      });
    },
  };
}
