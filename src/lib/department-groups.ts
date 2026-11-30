import { supabase } from "@/integrations/supabase/client";
import { translate } from "@/lib/i18n";

/**
 * Dividing people under their department, the way the schedule does it. The
 * schedule and the dashboard share this so a person sits under the same
 * heading on both.
 */

export interface DepartmentRow {
  id: string;
  name: string;
}

/** The heading key for anyone in no (known) department. */
export const NO_DEPARTMENT = "__none__";

/**
 * Hints for placing someone whose own department is blank: which departments
 * list each position, and which departments a supervisor runs whole.
 */
export interface DepartmentHints {
  positionDepartments: Map<string, Set<string>>;
  supervisedDepartments: Map<string, Set<string>>;
}

/** The company's departments, by name. Maintained on Organization → Departments. */
export async function fetchDepartments(companyId: string): Promise<DepartmentRow[]> {
  const { data, error } = await supabase
    .from("departments")
    .select("id, name")
    .eq("company_id", companyId)
    .order("name");
  if (error) throw error;
  return (data ?? []) as DepartmentRow[];
}

/**
 * What places someone under a department when their own is blank. Either list
 * failing to load only means fewer people are placed, never an error.
 */
export async function fetchDepartmentHints(companyId: string): Promise<DepartmentHints> {
  const [links, sups] = await Promise.all([
    supabase
      .from("department_positions")
      .select("department_id, position_id")
      .eq("company_id", companyId),
    supabase
      .from("supervisor_assignments")
      .select("supervisor_id, department_id, employee_id")
      .eq("company_id", companyId)
      .is("employee_id", null),
  ]);
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key) ?? new Set<string>();
    set.add(value);
    map.set(key, set);
  };
  const positionDepartments = new Map<string, Set<string>>();
  for (const l of links.data ?? []) add(positionDepartments, l.position_id, l.department_id);
  const supervisedDepartments = new Map<string, Set<string>>();
  for (const a of sups.data ?? []) add(supervisedDepartments, a.supervisor_id, a.department_id);
  return { positionDepartments, supervisedDepartments };
}

/**
 * Each person's department for the headings. Their own department wins.
 * Without one, a position that belongs to exactly one department places them
 * there, and failing that a supervisor goes under the one department they run.
 * Anyone still unplaced stays under "No department".
 */
export function placeInDepartments<
  M extends { id: string; position_id?: string | null; department_id: string | null },
>(members: M[], departments: DepartmentRow[], hints: DepartmentHints | undefined): M[] {
  if (!hints) return members;
  const known = new Set(departments.map((d) => d.id));
  const only = (ids: Set<string> | undefined) => {
    const live = [...(ids ?? [])].filter((id) => known.has(id));
    return live.length === 1 ? live[0] : null;
  };
  return members.map((m) => {
    if (m.department_id && known.has(m.department_id)) return m;
    const inferred =
      (m.position_id ? only(hints.positionDepartments.get(m.position_id)) : null) ??
      only(hints.supervisedDepartments.get(m.id));
    return inferred ? { ...m, department_id: inferred } : m;
  });
}

export type DepartmentGroup<T> = { id: string; name: string; members: T[] };

/**
 * Items divided under their department, departments in the company's order,
 * everyone without one last. A department nobody is in is left out rather
 * than shown as an empty heading. Order within a group is kept as given.
 */
export function groupByDepartment<T>(
  items: T[],
  departments: DepartmentRow[],
  departmentOf: (item: T) => string | null | undefined,
): DepartmentGroup<T>[] {
  const known = new Set(departments.map((d) => d.id));
  const byDept = new Map<string, T[]>();
  for (const item of items) {
    // A department that is gone, or on another company, counts as none
    // rather than dropping that person off the list entirely.
    const id = departmentOf(item);
    const key = id && known.has(id) ? id : NO_DEPARTMENT;
    if (!byDept.has(key)) byDept.set(key, []);
    byDept.get(key)!.push(item);
  }
  const out: DepartmentGroup<T>[] = departments
    .filter((d) => byDept.has(d.id))
    .map((d) => ({ id: d.id, name: d.name, members: byDept.get(d.id)! }));
  const rest = byDept.get(NO_DEPARTMENT);
  if (rest?.length)
    out.push({ id: NO_DEPARTMENT, name: translate("No department"), members: rest });
  return out;
}
