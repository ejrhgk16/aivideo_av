import { describe, expect, it, vi } from "vitest";

import { warnIfRootAccount } from "@/lib/dbAccount";

describe("warnIfRootAccount", () => {
  it("warns when the admin would connect as root", () => {
    const warn = vi.fn();
    warnIfRootAccount("root", warn);
    warnIfRootAccount(" ROOT ", warn);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0][0]).toContain("README.md");
  });

  it("stays quiet for a dedicated account or no setting", () => {
    const warn = vi.fn();
    for (const user of ["peeka_admin", undefined, "", "rootish"]) warnIfRootAccount(user, warn);
    expect(warn).not.toHaveBeenCalled();
  });
});
