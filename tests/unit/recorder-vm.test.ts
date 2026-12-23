// ops/recorder-vm.sh (#127, ADR-0008) against a fake az and curl on PATH: what it asks Azure for, in what order, that the
// VM is never left running, and what it refuses. Nothing here reaches Azure; the script's real run is a production step.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(process.cwd(), "ops/recorder-vm.sh");
const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const URL = "https://app.example.test";
const TAG = "course-manager-recorder";
const RG_ID = "/subscriptions/sub-1/resourceGroups/course-manager-rg";
const VM_ID = `${RG_ID}/providers/Microsoft.Compute/virtualMachines/cm-recorder`;
const ACTIONS = ["deallocate/action", "instanceView/read", "read", "start/action"].map((a) => `Microsoft.Compute/virtualMachines/${a}`);

type State = {
  /** "kind name" → its purpose tag ("None": no tag), as az prints it */
  tags: Record<string, string>;
  power: string;
  size: string;
  principal: string;
  role: string[];
  assigned: boolean;
  /** the group's disks, "name" or "name the-vm-it-is-attached-to", one a line */
  disks: string;
  /** az fails when its arguments contain this */
  fail: string;
  /** what the script on the VM prints */
  said: string;
};

// Answers the script's own calls as az 2.90 prints them with -o tsv, from one file per piece of state (fast: no node).
const FAKE_AZ = `#!/bin/bash
cd "$FAKE_DIR" || exit 9
line="$*"
echo "$line" >>calls
name= size= query= scripts= def=
for ((i = 1; i < $#; i++)); do
  n=$((i + 1))
  case \${!i} in -n) name=\${!n} ;; --size) size=\${!n} ;; --query) query=\${!n} ;; --scripts) scripts=\${!n} ;; --role-definition) def=\${!n} ;; esac
done
[[ ! $scripts ]] || cp "\${scripts#@}" on-vm.sh
fail=$(<fail)
if [[ $fail && $line == *"$fail"* ]]; then echo "ERROR: fake failure" >&2; exit 1; fi
case $line in
"role definition list"*) [[ ! -s role ]] || if [[ $query == "[0].id" ]]; then echo role-id-1; else printf '%s\\n' role-id-1 "$(<role)" "${RG_ID}"; fi ;;
"role definition create"*) grep -o 'Microsoft.Compute/[A-Za-z/]*' <<<"\${def%%AssignableScopes*}" | sort | paste -sd' ' >role; echo role-id-1 ;;
"role definition delete"*) : >role ;;
"role assignment list"*) [[ $query == *"principalId=='"* || $query == *"roleDefinitionId=='role-id-1'"* ]] || echo the-owners-own; cat assigned ;;
"role assignment create"*) echo assignment-1 >assigned ;;
"role assignment delete"*) : >assigned ;;
"group show"*) echo "${RG_ID}" ;;
"disk list"*)
  prefix=
  if [[ $query == *"starts_with(name, '"* ]]; then prefix=\${query#*starts_with(name, \\'}; prefix=\${prefix%%\\'*}; fi
  while read -r n vm; do [[ $n != "$prefix"* || ( $vm && $query == *'!managedBy'* ) ]] || echo "$n"; done <disks ;;
"disk delete"*) sed -i "/^$name\\b/d" disks ;;
"vm show"*)
  case $query in location) echo region-1 ;; powerState) cat power ;; hardwareProfile.vmSize) cat size ;; id) echo "${VM_ID}" ;; identity.principalId) cat principal ;; esac ;;
"vm identity assign"*) echo 00000000-0000-4000-8000-000000000001 >principal ;;
"vm start"*) echo "VM running" >power ;;
"vm deallocate"*) echo "VM deallocated" >power ;;
"vm resize"*) echo "$size" >size ;;
"vm run-command invoke"*) cat said ;;
"network vnet subnet create"*) ;;
*" list "*) [[ $query != *"name=='"* ]] || { n=\${query#*name==\\'}; cat "tag \${line%% list *} \${n%%\\'*}" 2>/dev/null || true; } ;;
"vm create"*) echo "VM running" >power; echo "$size" >size; echo ${TAG} | tee "tag vm $name" >"tag network nic \${name}VMNic" ;;
*" create "*) echo ${TAG} >"tag \${line%% create *} $name" ;;
"vm delete"*) rm -f "tag vm $name" "tag network nic \${name}VMNic" ;;
*" delete "*) rm -f "tag \${line%% delete *} $name" ;;
esac
`;
// The image check: GHCR's anonymous token, then the manifest.
const FAKE_CURL = `#!/bin/sh
[ ! -e "$FAKE_DIR/no-image" ] || exit 22
case "$*" in *token*) echo '{"token":"anonymous"}' ;; esac
`;

const HASH = "c".repeat(64);
let dir: string;
const read = (f: string) => readFileSync(join(dir, f), "utf8").trim();
const state = (): State => ({
  tags: Object.fromEntries(readdirSync(dir).filter((f) => f.startsWith("tag ")).map((f) => [f.slice(4), read(f)])),
  power: read("power"), size: read("size"), principal: read("principal"), fail: read("fail"), said: read("said"), disks: read("disks"),
  role: read("role").split(" ").filter(Boolean),
  assigned: read("assigned") !== "",
});
const set = ({ tags, role, assigned, ...rest }: Partial<State>) => {
  const put = (f: string, v: string) => writeFileSync(join(dir, f), v && `${v}\n`);
  if (tags) {
    for (const f of readdirSync(dir)) if (f.startsWith("tag ")) rmSync(join(dir, f));
    for (const [k, v] of Object.entries(tags)) put(`tag ${k}`, v);
  }
  if (role) put("role", role.join(" "));
  if (assigned !== undefined) put("assigned", assigned ? "assignment-1" : "");
  for (const [k, v] of Object.entries(rest)) put(k, v);
};
const calls = () => (existsSync(join(dir, "calls")) ? read("calls").split("\n") : []);
const changes = () => calls().filter((c) => !/^(group|vm|disk|network \w+( rule)?|role \w+) (list|show)/.test(c));
const run = (args: string[], env: Record<string, string> = {}) => {
  rmSync(join(dir, "calls"), { force: true });
  const r = spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8", env: { NODE_ENV: "test", PATH: `${dir}:${process.env.PATH}`, FAKE_DIR: dir, RETRY_S: "0", ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const create = (...extra: string[]) => run([...extra, "create", "Standard_D2as_v4", SHA, URL]);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "recorder-vm-"));
  writeFileSync(join(dir, "az"), FAKE_AZ);
  writeFileSync(join(dir, "curl"), FAKE_CURL);
  chmodSync(join(dir, "az"), 0o755);
  chmodSync(join(dir, "curl"), 0o755);
  set({ tags: { "vm course-manager-vm": "None" }, power: "", size: "", principal: "", role: [], assigned: false, disks: "", fail: "", said: `Enable succeeded: \n[stdout]\nrecorder-token-sha256 ${HASH}\n\n[stderr]\n` });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("create", () => {
  it("makes the VM with no public IP and no inbound rule, sets it up, gives the main VM's identity the role, and deallocates it", () => {
    const r = create();
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const vm = calls().find((c) => c.startsWith("vm create"))!;
    expect(vm).toContain("-n cm-recorder -l region-1 --image Ubuntu2404 --size Standard_D2as_v4");
    expect(vm).toContain("--public-ip-address  --nsg  "); // both empty: none
    expect(vm).toContain("--os-disk-size-gb 32");
    expect(calls().some((c) => c.includes("nsg rule create") || c.includes("open-port"))).toBe(false);
    expect(calls().find((c) => c.startsWith("network vnet subnet create"))).toContain("--network-security-group cm-recorder-nsg --default-outbound true");

    const role = calls().find((c) => c.startsWith("role definition create"))!;
    const def = JSON.parse(/--role-definition (\{.*\})/.exec(role)![1]!);
    expect(def.Actions.sort()).toEqual(ACTIONS);
    expect(def.AssignableScopes).toEqual([RG_ID]); // Microsoft advises against a single resource; the assignment is the limit
    expect(def.Name).toContain("cm-recorder"); // each recorder VM has its own role, so deleting one leaves another's
    expect(calls().find((c) => c.startsWith("role assignment create"))).toContain(`--role role-id-1 --assignee-object-id ${state().principal} --assignee-principal-type ServicePrincipal --scope ${VM_ID}`);

    expect(state().power).toBe("VM deallocated");
    // Deallocated as soon as the VM's own setup is done, before the steps that don't need it on.
    expect(calls().findIndex((c) => c.startsWith("vm deallocate"))).toBeLessThan(calls().findIndex((c) => c.startsWith("role definition create")));
    expect(r.out).toContain(`RECORDER_VM_ID=${VM_ID}`);
    expect(r.out).toContain(`insert into recorder_token (token_hash) values ('${HASH}') on conflict do nothing;`);
    expect(r.out).toContain(`delete from recorder_token where token_hash <> '${HASH}';`);
  });

  it("run again after it worked, makes and assigns nothing twice", () => {
    create();
    const r = create();
    expect(r.code).toBe(0);
    expect(changes().map((c) => c.split(" ").slice(0, 3).join(" "))).toEqual(["vm start -g", "vm run-command invoke", "vm deallocate -g"]);
  });

  it.each(["network vnet subnet create", "vm create", "vm run-command invoke", "vm identity assign", "role definition create", "role assignment create"])("after %s fails, leaves nothing running, and running it again finishes", (step) => {
    set({ fail: step });
    const first = create();
    expect(first.code).not.toBe(0);
    expect(["", "VM deallocated"]).toContain(state().power);
    set({ fail: "" });
    const again = create();
    expect(again.code).toBe(0);
    expect(state()).toMatchObject({ power: "VM deallocated", assigned: true, role: ACTIONS });
    expect(again.out).toContain(`RECORDER_VM_ID=${VM_ID}`);
  });

  // A lookup that fails must never read as "not there": that would make a second role, or skip a check.
  it.each(["vm list", "vm show -g", "network vnet list", "role definition list", "role assignment list"])("stops when %s fails, and leaves nothing running", (lookup) => {
    set({ fail: lookup });
    expect(create().code).not.toBe(0);
    expect(["", "VM deallocated"]).toContain(state().power);
    expect(changes().some((c) => c.startsWith("role assignment create"))).toBe(false);
    if (lookup !== "role assignment list") expect(state().role).toEqual([]);
  });

  it("deallocates the VM when the setup on it doesn't end with the token's hash, and shows what it said", () => {
    set({ said: "Enable succeeded: \n[stdout]\n\n[stderr]\nrecorder setup: couldn't pull the image" }); // az exits 0 even then
    const r = create();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("couldn't pull the image");
    expect(state().power).toBe("VM deallocated");
    expect(r.out).not.toContain("RECORDER_VM_ID=");
  });

  it("says loudly that the VM is still billed when it can't deallocate it", () => {
    set({ fail: "vm deallocate" });
    const r = create();
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/MAY BE STILL RUNNING, and billed by the hour/);
    expect(r.err).toContain("az vm deallocate -g course-manager-rg -n cm-recorder");
  });

  it("warns that Azure may still be making the VM when it stops before the VM is there", () => {
    set({ fail: "vm create" });
    const r = create();
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/Azure may still be creating cm-recorder/);
    expect(r.err).toContain("az vm deallocate -g course-manager-rg -n cm-recorder");
  });

  it("refuses another size, an image that isn't a full commit sha, an app address that isn't https, and an image that can't be pulled", () => {
    expect(run(["create", "Standard_B2s", SHA, URL]).code).not.toBe(0);
    expect(run(["create", "Standard_D2as_v4", "latest", URL]).code).not.toBe(0);
    expect(run(["create", "Standard_D2as_v4", SHA, "http://app.example.test"]).code).not.toBe(0);
    expect(run(["create", "Standard_D2as_v4", SHA, "https://x'; reboot"]).code).not.toBe(0);
    writeFileSync(join(dir, "no-image"), "");
    expect(create().err).toContain("public");
    expect(calls()).toEqual([]);
  });

  it("stops at a role of that name with other actions", () => {
    set({ role: ["Microsoft.Compute/virtualMachines/*"] });
    const r = create();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("other actions");
    expect(state()).toMatchObject({ assigned: false, power: "VM deallocated" });
  });
});

describe("the script it runs on the VM", () => {
  it("is valid sh, carries the unit file and the pinned image, and never prints or carries the token", () => {
    create();
    const f = join(dir, "on-vm.sh");
    execFileSync("sh", ["-n", f]);
    const s = readFileSync(f, "utf8");
    expect(s).toContain(`IMAGE='ghcr.io/piragenth-satkunananthan/course-manager-recorder:${SHA}'`);
    expect(s).toContain(`APP_URL='${URL}'`);
    expect(s).toContain(readFileSync("recorder/recorder.service").toString("base64"));
    expect(s).toMatch(/until \w+=\$\(apt-get -qq update 2>&1\); do/); // apt doesn't wait for the lists when Ubuntu's own job has them
    expect(s).toContain("[ $code -eq 28 ] || fail"); // the metadata service must time out from the container
    expect(s).toMatch(/^docker image prune -af\b/m); // or old images fill the disk
    expect(s).not.toMatch(/docker (volume|system)/); // the recordings not yet uploaded are in a volume
    // The token's file is only written, counted, moved, and hashed.
    const uses = s.split("\n").filter((l) => /recorder-token/.test(l) && !/^\s*#/.test(l));
    expect(uses.filter((l) => /\b(cat|echo|curl)\b/.test(l))).toEqual([]);
    expect(uses.at(-1)).toMatch(/^printf 'recorder-token-sha256 %s\\n' "\$\(sha256sum <.*>&3$/);
  });
});

describe("the other subcommands", () => {
  beforeEach(() => void create());

  it("rotate-token asks for a new token on the VM and prints only its hash, as SQL", () => {
    const r = run(["rotate-token"]);
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, "on-vm.sh"), "utf8")).toContain("ROTATE='1'");
    expect(r.out).toContain(`delete from recorder_token where token_hash <> '${HASH}';`);
    expect(state().power).toBe("VM deallocated");
  });

  it("set-image pins another commit and keeps the token and the app's address", () => {
    const r = run(["set-image", OTHER_SHA]);
    expect(r.code).toBe(0);
    const s = readFileSync(join(dir, "on-vm.sh"), "utf8");
    expect(s).toContain(`course-manager-recorder:${OTHER_SHA}'`);
    expect(s).toContain("APP_URL=''");
    expect(s).toContain("ROTATE=''");
    expect(state().power).toBe("VM deallocated");
  });

  it("resize changes the size without starting the VM", () => {
    expect(run(["resize", "Standard_D4as_v4"]).code).toBe(0);
    expect(state()).toMatchObject({ size: "Standard_D4as_v4", power: "VM deallocated" });
    expect(changes()).toEqual(["vm resize -g course-manager-rg -n cm-recorder --size Standard_D4as_v4 -o none"]);
  });

  it("status only reads", () => {
    expect(run(["status"]).code).toBe(0);
    expect(changes()).toEqual([]);
  });

  it("delete removes the role before the VM, then the network, and can be run again", () => {
    set({ fail: "network vnet delete" });
    expect(run(["delete"]).code).not.toBe(0);
    set({ fail: "" });
    const r = run(["delete"]);
    expect(r.code).toBe(0);
    expect(state()).toMatchObject({ tags: { "vm course-manager-vm": "None" }, role: [], assigned: false });
    expect(calls().some((c) => c.includes("group delete"))).toBe(false);
  });

  it("delete removes the recorder's role assignment and leftover disk, and no other in the subscription or the group", () => {
    set({ disks: "course-manager-vm_OsDisk_1\ncm-recorder_OsDisk_1\ncm-recorder_OsDisk_2 another-vm" });
    expect(run(["delete"]).code).toBe(0);
    expect(calls().filter((c) => c.startsWith("role assignment delete"))).toEqual(["role assignment delete --ids assignment-1 -o none"]);
    expect(state().disks).toBe("course-manager-vm_OsDisk_1\ncm-recorder_OsDisk_2 another-vm");
  });

  it("delete removes the role even when the VM was deleted another way", () => {
    set({ tags: { "vm course-manager-vm": "None" } });
    expect(run(["delete"]).code).toBe(0);
    expect(state()).toMatchObject({ role: [], assigned: false });
  });

  it.each(["vm list", "vm show -d", "group show", "role assignment list", "role definition list"])("delete removes nothing when %s fails", (lookup) => {
    const before = state().tags;
    set({ fail: lookup });
    expect(run(["delete"]).code).not.toBe(0);
    expect(state().tags).toEqual(before);
  });

  it.each([["rotate-token"], ["set-image", SHA], ["resize", "Standard_D4as_v4"], ["delete"], ["create", "Standard_D2as_v4", SHA, URL]])("%s changes nothing while the VM is running or starting: a class may be being recorded", (...args) => {
    for (const power of ["VM running", "VM starting"]) {
      set({ power });
      const r = run(args);
      expect(r.code).not.toBe(0);
      expect(r.err).toContain("running");
      expect(changes()).toEqual([]);
    }
  });
});

describe("refusals", () => {
  it.each([["delete"], ["resize", "Standard_D2as_v4"], ["rotate-token"], ["set-image", SHA], ["create", "Standard_D2as_v4", SHA, URL]])("%s refuses the main VM, in any case, and a VM without the recorder's tag", (...args) => {
    for (const name of ["course-manager-vm", "Course-Manager-VM"]) {
      const r = run(args, { RECORDER_VM_NAME: name });
      expect(r.code).not.toBe(0);
      expect(r.err).toContain("main VM");
      expect(calls()).toEqual([]);
    }
    for (const tag of ["None", "zoom-test-125"]) {
      set({ tags: { "vm cm-recorder": tag } });
      const r = run(args);
      expect(r.code).not.toBe(0);
      expect(r.err).toContain("not tagged");
      expect(changes()).toEqual([]);
    }
  });

  it("delete leaves a network it didn't make", () => {
    create();
    set({ tags: { ...state().tags, "network vnet cm-recorder-vnet": "None" } });
    const r = run(["delete"]);
    expect(r.code).not.toBe(0);
    expect(state().tags["network vnet cm-recorder-vnet"]).toBe("None");
  });
});

describe("--dry-run", () => {
  it.each([["create", "Standard_D4as_v4", SHA, URL], ["status"], ["rotate-token"], ["set-image", SHA], ["resize", "Standard_D4as_v4"], ["delete"]])("%s prints each az command and runs none", (...args) => {
    const r = run(["--dry-run", ...args]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("+ az ");
    expect(calls()).toEqual([]);
  });

  it("shows creating, setting up, the role and deallocating", () => {
    const { out } = create("--dry-run");
    for (const c of ["'vm' 'create'", "'run-command' 'invoke'", "'identity' 'assign'", "'role' 'definition' 'create'", "'role' 'assignment' 'create'", "'vm' 'deallocate'"]) expect(out).toContain(c);
  });
});
