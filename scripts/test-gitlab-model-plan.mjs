import assert from "node:assert/strict";
import { test } from "node:test";
import { registerModelPlan } from "../harness/pstack/opencode/src/model-plan.ts";

async function plan(models, seats) {
  let tool;
  await registerModelPlan({
    model: {
      list: async () => ({
        data: models.map((model) => ({
          providerID: "gitlab",
          package: "aisdk:gitlab-ai-provider",
          enabled: true,
          ...model,
        })),
      }),
    },
    permission: { assert: async () => {} },
    tool: {
      transform: async (edit) =>
        edit({
          namespace() {},
          add(entry) {
            tool = entry;
          },
        }),
    },
  });
  const { content } = await tool.execute({ seats }, { agent: "build" });
  return JSON.parse(content);
}

const cap = "Choose an effort at or below xhigh.";
const confirm = "Confirm the selected variant's effort before changing its budget.";

for (const { modelID, settings, body } of [
  {
    modelID: "duo-chat-fable-5-2",
    settings: (effort) => ({ thinking: { type: "adaptive", effort } }),
    body: (effort) => ({ output_config: { effort } }),
  },
  {
    modelID: "duo-chat-gpt-6-1-sol",
    settings: (reasoningEffort) => ({ reasoningEffort }),
    body: (effort) => ({ reasoning: { effort } }),
  },
  {
    modelID: "duo-chat-gpt-5-5",
    settings: (reasoningEffort) => ({ reasoningEffort }),
    body: (reasoning_effort) => ({ reasoning_effort }),
  },
]) {
  test(`GitLab model planning reads ${modelID} effort after raw overrides`, async () => {
    const ref = "gitlab/worker";
    const models = [
      {
        id: "worker",
        modelID,
        settings: settings("max"),
        variants: [
          { id: "generated", settings: settings("max") },
          { id: "safe", settings: settings("medium") },
          { id: "override", body: body("high") },
          { id: "cleared", body: body(null) },
          { id: "raw-max", settings: settings("low"), body: body("max") },
        ],
      },
    ];
    const cases = [
      [{ model: ref }, { issue: cap }],
      [{ model: `${ref}#generated`, efforts: { generated: "low" } }, { issue: cap }],
      [{ model: `${ref}#generated`, target: "medium" }, { model: `${ref}#safe` }],
      [{ model: `${ref}#override` }, {}],
      [{ model: `${ref}#override`, target: "high" }, {}],
      [{ model: `${ref}#cleared` }, {}],
      [{ model: `${ref}#cleared`, target: "high", efforts: { cleared: "low" } }, { issue: confirm }],
      [{ model: `${ref}#raw-max` }, { issue: cap }],
    ];
    assert.deepEqual(
      await plan(
        models,
        cases.map(([seat]) => seat),
      ),
      cases.map(([seat, expected]) => ({ model: seat.model, ...expected })),
    );
  });
}

test("GitLab model planning does not infer effort for workflow or unregistered route IDs", async () => {
  const models = [
    {
      modelID: "duo-workflow-sonnet-5-5",
      settings: { thinking: { type: "adaptive", effort: "max" } },
      body: { output_config: { effort: "max" } },
    },
    {
      modelID: "duo-chat-gpt-6-99-sol",
      settings: { reasoningEffort: "max" },
      body: { reasoning: { effort: "max" } },
    },
  ].map(({ modelID, settings, body }) => ({
    id: modelID,
    modelID,
    variants: [{ id: "max", settings, body }],
  }));
  const choices = models.map(({ id }) => ({ model: `gitlab/${id}#max` }));
  assert.deepEqual(
    await plan(
      models,
      choices.flatMap((seat) => [seat, { ...seat, target: "high", efforts: { max: "high" } }]),
    ),
    choices.flatMap((seat) => [seat, { ...seat, issue: confirm }]),
  );
});

test("GitLab model planning follows the canonical provider of an alias", async () => {
  const id = "duo-chat-gpt-5-5";
  const variants = [
    { id: "max", settings: { reasoningEffort: "max" } },
    { id: "high", settings: { reasoningEffort: "high" } },
  ];
  const models = [
    { providerID: "gitlab-fixture", canonical: "gitlab", id, modelID: id, variants },
    { providerID: "unrelated-fixture", canonical: "unrelated", id, modelID: id, variants },
  ];
  const alias = `gitlab-fixture/${id}`;
  const unrelated = { model: `unrelated-fixture/${id}#max` };
  assert.deepEqual(
    await plan(models, [{ model: `${alias}#max` }, { model: `${alias}#max`, target: "high" }, unrelated]),
    [{ model: `${alias}#max`, issue: cap }, { model: `${alias}#high` }, unrelated],
  );
});
