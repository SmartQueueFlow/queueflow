import { employeeRole, type Role, type StaffProfile } from "../../../shared/v2";
import { requireUser, type GatewayRequest } from "../shared/auth";
export class Fault extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function demand(
  value: unknown,
  message = "Invalid request.",
  status = 400,
): asserts value {
  if (!value) throw new Fault(status, message);
}
export interface Employee {
  sub: string;
  role: Role;
  profile?: StaffProfile;
}
export async function authorize(
  event: GatewayRequest,
  access: Role | "employee",
  load: (sub: string) => Promise<StaffProfile | undefined>,
): Promise<Employee> {
  const user = requireUser(event);
  if ("statusCode" in user)
    throw new Fault(user.statusCode, user.error.message);
  const role = employeeRole(user.groups);
  demand(
    role && (access === "employee" || role === access),
    "Employee access denied.",
    403,
  );
  const profile = role === "Staff" ? await load(user.sub) : undefined;
  demand(
    role === "Admin" ||
      (profile?.status === "ACTIVE" && profile.sub === user.sub),
    "An active staff account is required.",
    403,
  );
  return { role, sub: user.sub, profile };
}
