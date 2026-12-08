const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_student_1";
const BOB_UID = "bob_student_2";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

function sampleNotebookPayload(uid, now) {
  return {
    userId: uid,
    title: "SEE Math Practice Set 1",
    subject: "Mathematics",
    gradeLevel: "Grade 10",
    studentName: "Aarav Sharma",
    sourceFileName: "math_exam.pdf",
    sourceType: "PDF",
    localSourcePath: "/data/user/0/app/files/math_exam.pdf",
    questionCount: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function sampleQuestionPayload(uid, notebookId, now) {
  return {
    userId: uid,
    notebookId: notebookId,
    orderIndex: 0,
    label: "Q1",
    questionText: "Solve x^2 + 5x + 6 = 0",
    questionType: "EQUATION",
    marks: "4",
    blocks: [
      {
        blockId: "blk_1",
        type: "TEXT",
        content: "Factoring the quadratic equation:",
        localImagePath: "",
        ruledBackground: false,
      },
      {
        blockId: "blk_2",
        type: "MATH",
        content: "(x + 2)(x + 3) = 0 => x = -2, -3",
        localImagePath: "",
        ruledBackground: false,
      },
    ],
    aiAssistanceNote: "",
    solved: true,
    createdAt: now,
    updatedAt: now,
  };
}

test("Unauthenticated user cannot read or write notebooks or questions", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const past = new Date(Date.now() - 2000);

  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("notebooks").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("notebooks").doc("nb_1").set(sampleNotebookPayload(ALICE_UID, past))
  );
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("notebooks")
      .doc("nb_1")
      .collection("questions")
      .doc("q_1")
      .set(sampleQuestionPayload(ALICE_UID, "nb_1", past))
  );
});

test("Authenticated owner can create, read, update, and list notebooks and questions", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);

  const nbRef = aliceDb.collection("users").doc(ALICE_UID).collection("notebooks").doc("nb_1");
  await assertSucceeds(nbRef.set(sampleNotebookPayload(ALICE_UID, created)));

  const qRef = nbRef.collection("questions").doc("q_1");
  await assertSucceeds(qRef.set(sampleQuestionPayload(ALICE_UID, "nb_1", created)));

  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).collection("notebooks").get());
  await assertSucceeds(nbRef.collection("questions").get());

  await assertSucceeds(
    nbRef.update({
      title: "Updated Math Notebook",
      questionCount: 2,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertSucceeds(
    qRef.update({
      questionText: "Solve x^2 + 5x + 6 = 0 and verify.",
      solved: true,
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Rejects cross-user access, ghost fields, @DocumentId id key, and immutable createdAt mutations", async () => {
  const past = new Date(Date.now() - 10000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("users").doc(BOB_UID).collection("notebooks").doc("bob_nb").set(sampleNotebookPayload(BOB_UID, past));
    await db
      .collection("users")
      .doc(BOB_UID)
      .collection("notebooks")
      .doc("bob_nb")
      .collection("questions")
      .doc("bob_q1")
      .set(sampleQuestionPayload(BOB_UID, "bob_nb", past));
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertFails(aliceDb.collection("users").doc(BOB_UID).collection("notebooks").get());
  await assertFails(aliceDb.collection("users").doc(BOB_UID).collection("notebooks").doc("bob_nb").get());
  await assertFails(
    aliceDb.collection("users").doc(BOB_UID).collection("notebooks").doc("bob_nb").update({
      title: "Hijacked",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject extra @DocumentId 'id' field or ghost fields on create
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("notebooks")
      .doc("nb_bad")
      .set({ ...sampleNotebookPayload(ALICE_UID, past), id: "nb_bad" })
  );

  // Reject future timestamp
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("notebooks")
      .doc("nb_future")
      .set(sampleNotebookPayload(ALICE_UID, new Date(Date.now() + 60000)))
  );

  // Reject mutating createdAt on update
  const nbRef = aliceDb.collection("users").doc(ALICE_UID).collection("notebooks").doc("nb_2");
  await assertSucceeds(nbRef.set(sampleNotebookPayload(ALICE_UID, past)));
  await assertFails(
    nbRef.update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );
});
