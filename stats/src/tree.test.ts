import { expect, test } from "bun:test"
import { descendantsOf } from "./tree"

function parents(links: Record<string, string | undefined>) {
  return (id: string) => links[id]
}

test("a child and a grandchild are descendants, in family order", () => {
  const family = ["root", "child", "grandchild"]
  const links = { child: "root", grandchild: "child" }
  expect(descendantsOf("root", family, parents(links))).toEqual(["child", "grandchild"])
})

test("a sibling and an ancestor of the root are not descendants", () => {
  const family = ["root", "child", "sibling", "ancestor"]
  const links = { root: "ancestor", child: "root", sibling: "ancestor", ancestor: undefined }
  expect(descendantsOf("root", family, parents(links))).toEqual(["child"])
})

test("an orphan whose parent is unknown is not a descendant", () => {
  const family = ["root", "orphan"]
  const links = { orphan: "missing-parent" }
  expect(descendantsOf("root", family, parents(links))).toEqual([])
})

test("a parent cycle that never reaches the root ends and returns nothing", () => {
  const family = ["root", "a", "b"]
  const links = { a: "b", b: "a" }
  expect(descendantsOf("root", family, parents(links))).toEqual([])
})

test("the root itself is never returned, even when its parent chain loops back to it", () => {
  const family = ["root", "child"]
  const links = { root: "child", child: "root" }
  expect(descendantsOf("root", family, parents(links))).toEqual(["child"])
})
