/** Selection paths use sibling indexes, so identical task titles remain distinct. */
export interface ImportTree { subtasks?: ImportTree[] }

export function childPath(parent: string, index: number): string {
  return parent ? `${parent}.${index}` : String(index);
}

export function allSubtaskPaths(task: ImportTree, parent = ''): string[] {
  return (task.subtasks ?? []).flatMap((child, index) => {
    const path = childPath(parent, index);
    return [path, ...allSubtaskPaths(child, path)];
  });
}

/** Selecting a descendant selects its ancestors; clearing a parent clears its branch. */
export function setSubtaskSelected(selected: Set<string>, path: string, checked: boolean): void {
  if (checked) {
    const parts = path.split('.');
    while (parts.length) {
      selected.add(parts.join('.'));
      parts.pop();
    }
  } else {
    for (const key of selected) {
      if (key === path || key.startsWith(`${path}.`)) selected.delete(key);
    }
  }
}

/** Make an independent tree; generating imported IDs must not mutate the source. */
export function selectedTaskTree<T extends ImportTree>(task: T, selected: ReadonlySet<string>, parent = ''): T {
  const subtasks = (task.subtasks ?? []).flatMap((child, index) => {
    const path = childPath(parent, index);
    return selected.has(path) ? [selectedTaskTree(child, selected, path)] : [];
  });
  return { ...task, subtasks } as T;
}
