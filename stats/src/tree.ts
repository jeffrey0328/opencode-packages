// The ids in `family` whose parent chain reaches `rootID`, in `family` order. `rootID` itself is never returned.
export function descendantsOf(rootID: string, family: readonly string[], parentOf: (id: string) => string | undefined) {
  return family.filter((id) => id !== rootID && reaches(id, rootID, parentOf))
}

function reaches(id: string, ancestorID: string, parentOf: (id: string) => string | undefined) {
  const seen = new Set<string>()
  let current = parentOf(id)

  while (current !== undefined && !seen.has(current)) {
    if (current === ancestorID) return true

    seen.add(current)
    current = parentOf(current)
  }

  return false
}
