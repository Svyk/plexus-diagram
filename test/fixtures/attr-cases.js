// Round 9: outlines from attributes-data-model-new.md and one outline per ambiguity (plan-a section 1, A1-A17).
// Plain data, read-only for other units. Nodes are { uid, string, order?, children? }.

const n = (uid, string, children, order) => {
  const node = { uid, string };
  if (order != null) node.order = order;
  if (children) node.children = children;
  return node;
};

// The doc's worked example: Project Apollo (page-apollo).
export const APOLLO = {
  entity: { title: "Project Apollo", uid: "page-apollo" },
  kids: [
    n("blk-status", "Status:: Active", null, 0),
    n("blk-owner", "Owner:: [[Jane Doe]]", null, 1),
    n("blk-tags", "Tags::", [n("blk-tag1", "[[urgent]]", null, 0), n("blk-tag2", "[[backend]]", null, 1)], 2),
  ],
};

// The doc's three harc pulls, with :node/title pulled on attribute and page values.
export const APOLLO_HARCS = [
  {
    ":block/uid": "harc-1",
    ":harc/e": [{ ":block/uid": "page-apollo" }],
    ":harc/a": [{ ":block/uid": "page-status", ":node/title": "Status" }],
    ":harc/v": [{ ":block/uid": "v-harc-1", ":harc/v-string": "Active" }],
    ":harc/e-source": [{ ":block/uid": "page-apollo" }],
    ":harc/a-source": [{ ":block/uid": "blk-status" }],
    ":harc/v-source": [{ ":block/uid": "blk-status" }],
  },
  {
    ":block/uid": "harc-2",
    ":harc/e": [{ ":block/uid": "page-apollo" }],
    ":harc/a": [{ ":block/uid": "page-owner", ":node/title": "Owner" }],
    ":harc/v": [{ ":block/uid": "page-jane", ":node/title": "Jane Doe" }],
    ":harc/e-source": [{ ":block/uid": "page-apollo" }],
    ":harc/a-source": [{ ":block/uid": "blk-owner" }],
    ":harc/v-source": [{ ":block/uid": "blk-owner" }],
  },
  {
    ":block/uid": "harc-3",
    ":harc/e": [{ ":block/uid": "page-apollo" }],
    ":harc/a": [{ ":block/uid": "page-tags", ":node/title": "Tags" }],
    ":harc/v": [{ ":block/uid": "page-urgent", ":node/title": "urgent" }, { ":block/uid": "page-backend", ":node/title": "backend" }],
    ":harc/e-source": [{ ":block/uid": "page-apollo" }],
    ":harc/a-source": [{ ":block/uid": "blk-tags" }],
    ":harc/v-source": [{ ":block/uid": "blk-tag1" }, { ":block/uid": "blk-tag2" }],
  },
];

// Attributes on relationships: Role:: Lead under Owner:: [[Jane Doe]].
export const APOLLO_ROLE = {
  entity: { title: "Project Apollo", uid: "page-apollo" },
  kids: [n("blk-owner", "Owner:: [[Jane Doe]]", [n("blk-role", "Role:: Lead")])],
};

// Exclusivity: a non-blank tail claims the value; children are sub-content.
export const EXCLUSIVE = {
  kids: [n("ex-status", "Status:: Active", [n("ex-c1", "[[Other]]"), n("ex-c2", "a note")])],
};

// A5 / R8: bare Name:: with no tail and no children.
export const EMPTY_BARE = { kids: [n("eb-status", "Status::")] };

// A1: two Status:: blocks under one entity.
export const TWO_BLOCKS = {
  kids: [n("tb-1", "Status:: Active"), n("tb-x", "plain"), n("tb-2", "Status:: Blocked")],
};

// A2: one refs-only child with several refs.
export const MULTI_REF_CHILD = { kids: [n("mr-tags", "Tags::", [n("mr-c", "[[a]] [[b]] #c")])] };

// A3: a child that is a ref plus text is one node value.
export const REF_PLUS_TEXT = { kids: [n("rt-owner", "Owner::", [n("rt-c", "see [[Jane]] today")])] };

// A4: children of a value child do not count.
export const VALUE_CHILD_KIDS = {
  kids: [n("vk-tags", "Tags::", [n("vk-a", "[[a]]", [n("vk-a1", "[[deep]]"), n("vk-a2", "Kind:: x")])])],
};

// A6: blank and class-tag-only children are not values.
export const BLANK_CHILDREN = {
  kids: [n("bc-tags", "Tags::", [n("bc-1", ""), n("bc-2", "  #.hidden "), n("bc-3", "#[[.also hidden]]"), n("bc-4", "[[a]]")])],
};

// A7: page attributes under a single-ref block elsewhere (a daily note).
export const PROXY_DAILY = {
  page: { title: "December 11th, 2026" },
  block: n("pd-ref", "[[Project Apollo]]", [n("pd-status", "Status:: Active"), n("pd-owner", "Owner:: [[B]]")]),
};

// A8: a block ref parent proxies to the referenced block.
export const PROXY_BLOCK = {
  block: n("pb-ref", "((abc123))", [n("pb-owner", "Owner:: [[B]]")]),
};

// A9: what counts as exactly one reference.
export const SINGLE_REFS = [
  ["[[A]]", { title: "A" }],
  ["#A", { title: "A" }],
  ["#[[A B]]", { title: "A B" }],
  ["((abc123))", { uid: "abc123" }],
  ["  [[A]]  ", { title: "A" }],
  ["[[A]] #.red", { title: "A" }],
  ["#[[.x]] [[A]]", { title: "A" }],
  ["[[Jane [[Doe]]]]", { title: "Jane [[Doe]]" }],
  ["[alias]([[A]])", null],
  ["{{embed: [[A]]}}", null],
  ["{{[[TODO]]}} [[A]]", null],
  ["[[A]] [[B]]", null],
  ["[[A]]:: x", null],
  ["Status:: [[A]]", null],
  ["[[A]] text", null],
  ["", null],
  ["#.red", null],
];

// A10: attribute children of a refs-only value child are about the referenced page, not the relationship.
export const VALUE_CHILD_ATTRS = {
  kids: [n("vc-owner", "Owner::", [n("vc-jane", "[[Jane]]", [n("vc-role", "Role:: Lead")])])],
};

// A11: pass-through under pass-through, and depth.
export const PASS_NESTED = {
  passThrough: ["Custom"],
  kids: [n("pn-meta", "roam/meta::", [n("pn-custom", "Custom:: inert", [n("pn-status", "Status:: Active")]), n("pn-owner", "Owner:: [[B]]")])],
};

// A12: plain children and a tail on a pass-through block are inert.
export const PASS_INERT = {
  kids: [n("pi-meta", "roam/meta:: some text", [n("pi-plain", "just a line"), n("pi-ref", "[[X]]"), n("pi-status", "Status:: Done")])],
};

// A13: name spellings. [string, name or null]
export const NAMES = [
  ["Status:: x", "Status"],
  ["Status::", "Status"],
  ["[[Status]]:: x", "Status"],
  ["[[hello [[world]]]]:: x", "hello [[world]]"],
  ["hello [[world]]:: x", "hello [[world]]"],
  ["#Status:: x", "#Status"],
  ["#.red Status:: x", "Status"],
  ["Status #[[.red]]:: x", "Status"],
  ["  Status :: x", "Status"],
  ["a:b:: x", null],
  ["[[a::b]]", null],
  ["x".repeat(61) + ":: y", null],
  ["x".repeat(60) + ":: y", "x".repeat(60)],
  ["Intro\nStatus:: Active", null],
  ["#.red:: x", null],
  [":: x", null],
  ["no attr", null],
];

// A14: commas between refs make the tail text.
export const COMMA_REFS = { kids: [n("cr-tags", "Tags:: [[a]], [[b]]")] };

// A15: a later Name:: line inside a block's own text is not an attribute.
export const LATER_LINE = { kids: [n("ll-1", "Intro line\nStatus:: Active")] };

// A16: nested refs inside a value ref: only the outer page.
export const NESTED_VALUE = { kids: [n("nv-owner", "Owner:: [[Jane [[Doe]]]]")] };

// A17: child order, then token order, from block order fields.
export const ORDERED = {
  kids: [
    n("or-tags", "Tags::", [n("or-c2", "[[c]] [[d]]", null, 2), n("or-c0", "[[a]]", null, 0), n("or-c1", "[[b]]", null, 1)], 1),
    n("or-first", "First:: one", null, 0),
  ],
};

// Class tags in every position.
export const CLASS_TAGS = {
  kids: [
    n("ct-blank", "Status:: #.red", [n("ct-v", "[[Active]]")]),
    n("ct-text", "Note:: Active #.red done"),
    n("ct-refs", "Owner:: [[Jane]] #[[.chip]]"),
    n("ct-name", "#.x Kind:: thing"),
  ],
};

// Write-rule fixtures: one entity per row of the write-rules table.
export const WRITE_FORMS = {
  none: { home: "home", kids: [n("w-other", "Other:: x")] },
  text: { home: "home", kids: [n("w-text", "Status:: Active")] },
  textKids: { home: "home", kids: [n("w-textk", "Status:: Active", [n("w-textk-c", "sub")])] },
  textRef: { home: "home", kids: [n("w-textref", "Status:: see [[B]]")] },
  refOne: { home: "home", kids: [n("w-ref1", "Status:: [[Active]]")] },
  refMany: { home: "home", kids: [n("w-refn", "Status:: [[Active]] [[Blocked]]")] },
  childOne: { home: "home", kids: [n("w-c1", "Status::", [n("w-c1-v", "[[Active]]", null, 0)])] },
  childOneText: { home: "home", kids: [n("w-c1t", "Status::", [n("w-c1t-v", "Active", null, 0)])] },
  childOneKids: { home: "home", kids: [n("w-c1k", "Status::", [n("w-c1k-v", "Active", [n("w-c1k-vv", "detail")], 0)])] },
  childMany: { home: "home", kids: [n("w-cn", "Status::", [n("w-cn-a", "[[Active]]", null, 0), n("w-cn-b", "[[Blocked]]", null, 1)])] },
  childTokens: { home: "home", kids: [n("w-ct", "Status::", [n("w-ct-v", "[[Active]] [[Blocked]]", null, 0)])] },
  bare: { home: "home", kids: [n("w-bare", "Status::")] },
  bareRel: { home: "home", kids: [n("w-barer", "Status::", [n("w-barer-r", "Since:: 2026")])] },
};
