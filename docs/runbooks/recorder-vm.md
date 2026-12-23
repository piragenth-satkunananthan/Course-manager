# Runbook: the recorder VM

*   **Tickets:** #127, #130. **Decision:** `docs/adr/0008-recorder-vm.md`.
*   **Who runs it:** these are production actions. The product owner runs them, or approves each one (`CLAUDE.md`).
*   **Tool:** `ops/recorder-vm.sh`, on the laptop, signed in with `az login`. `--dry-run` before any subcommand prints every `az` command and the script for the VM, and runs nothing.

The recorder VM (`cm-recorder`) is in the main VM's resource group and region, in a network of its own. It has no public IP and no inbound rule, and there is no SSH: the script sets it up through Azure's Run Command. It is **off (deallocated)** unless the worker has started it for a class.

## Before you start

1. **The image is on GHCR and public.** CI pushes `course-manager-recorder:<commit sha>` for every commit on `main`. A new GHCR package is **private**, even in a public repository, and the VM has no sign-in. Once, on GitHub: *Packages → course-manager-recorder → Package settings → Change visibility → Public*. This can't be undone. `create` and `set-image` stop before touching Azure if the image can't be pulled.
2. **The size is `Standard_D4as_v4`**: the second #125 test held the CPU of a `Standard_D2as_v4` at 98–99% (`docs/zoom-test-run.md`).
3. **The app is deployed** with the recorder API (#127), so the `recorder_token` table exists.
4. **Nothing to register.** Everything here is in `Microsoft.Compute` and `Microsoft.Network`, which the main VM already uses, and `Microsoft.Authorization`, which Azure registers by default. (Only if `az` answers `MissingSubscriptionRegistration`: `az provider register -n <the provider it names> --wait`.)
5. Your account must be **Owner** (or User Access Administrator) of the resource group, to make the role.

## Create

```bash
ops/recorder-vm.sh --dry-run create Standard_D4as_v4 <commit sha on main> https://<APP_HOST>   # read it first
ops/recorder-vm.sh create Standard_D4as_v4 <commit sha on main> https://<APP_HOST>
```

It takes 7 to 15 minutes and ends with the VM deallocated. Run it where nothing cuts it off: a killed script can't deallocate the VM, which then costs $4.40 a day. Whatever it says at the end, `ops/recorder-vm.sh status` must show `VM deallocated`. Don't deploy the app meanwhile.

Then, at a time with no online class in the next hour, in this order:

1. Run the SQL it prints on the main VM. It holds only the token's SHA-256. The token was made on the recorder VM and stays there.
2. Prove that it starts from cold and that the app takes its token: `az vm start -g course-manager-rg -n cm-recorder`, then on the main VM repeat `select last_used_at from recorder_token;` until it shows a time (about a minute; allow five). Leave the VM on.
3. Put the `RECORDER_VM_ID=…` line it prints into `/opt/course-manager/.env` on the main VM, and run `cd /opt/course-manager && sudo docker compose up -d worker`. `compose.yaml` passes it to the worker. From now on the worker starts and deallocates the VM. With no class due it deallocates it within a minute or two, which proves the identity and the role: `status` shows `VM deallocated`, and the worker's log has `recorder vm` with `deallocate`. If it doesn't, run `az vm deallocate -g course-manager-rg -n cm-recorder` yourself.

**If it stops halfway**, it deallocates the VM and says why. Run the same command again: it goes on from what is there. If it says Azure *may still be creating* the VM, stopping the script didn't stop Azure: wait a few minutes, run `ops/recorder-vm.sh status`, and if it says `VM running`, run the `az vm deallocate` line it printed (`ResourceNotFound` a few minutes later means no VM was made). If it says the VM *may be still running*, run the `az vm deallocate` line it prints first; until then the VM is billed by the hour. If `az` says `SkuNotAvailable`, Azure has none of that size free in the region: try later. If the VM itself is broken, `delete` and `create` again.

### If the VM can't reach the internet

The VM uses Azure's *default outbound access*, which is free. Azure no longer turns it on by itself in new networks, so the script does. If setup hangs without an answer, press Ctrl-C (the script deallocates the VM), and give it a public IP instead, about $3.65 a month. The VM is still closed: the network's security group has no inbound rule. The address must be in the VM's region, which isn't the resource group's.

```bash
az network public-ip create -g course-manager-rg -n cm-recorder-ip --sku Standard \
  -l "$(az vm show -g course-manager-rg -n cm-recorder --query location -o tsv)" --tags purpose=course-manager-recorder
az network nic ip-config update -g course-manager-rg --nic-name cm-recorderVMNic -n ipconfigcm-recorder --public-ip-address cm-recorder-ip
```

`delete` doesn't remove this address: afterwards, `az network public-ip delete -g course-manager-rg -n cm-recorder-ip`.

## Check

```bash
ops/recorder-vm.sh status      # reads only
```

**Expected:** the chosen size, `VM deallocated` outside classes, no public IP, no rules listed, and exactly one role line, whose scope ends in `/virtualMachines/cm-recorder`.

On the main VM, check that the worker can use the managed identity. This prints the VM's power state and no secret:

```bash
cd /opt/course-manager && sudo docker compose exec -T worker node -e '
const imds = "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https%3A%2F%2Fmanagement.azure.com%2F";
(async () => {
  const t = await fetch(imds, { headers: { Metadata: "true" } });
  if (!t.ok) return console.log("no identity token:", t.status);
  const { access_token } = await t.json();
  const v = await fetch(`https://management.azure.com${process.env.RECORDER_VM_ID}/instanceView?api-version=2026-04-01`, { headers: { authorization: `Bearer ${access_token}` } });
  console.log(v.status, v.ok ? (await v.json()).statuses.map((s) => s.code).join(" ") : "");
})()'
```

**Expected:** `200 … PowerState/deallocated`. `no identity token: 400` means the main VM has no identity; `403` right after `create` means the role isn't known everywhere yet, so wait 10 minutes.

## Before a change

`rotate-token`, `set-image` and a second `create` turn the VM on for a few minutes. The worker sees a recorder that is on with no class, and **deallocates it within a minute**. So pause the worker's part first. On the main VM:

```bash
cd /opt/course-manager
sudo sed -i 's/^RECORDER_VM_ID=/#&/' .env && sudo docker compose up -d worker      # pause
sudo sed -i 's/^#RECORDER_VM_ID=/RECORDER_VM_ID=/' .env && sudo docker compose up -d worker      # go on again
```

Choose a time with no online class in the next hour: while paused, nothing is recorded. The script refuses to change a VM that is running, because a class may be being recorded.

## Rotate the token

Do this if the token may have leaked, or the VM was tampered with. Pause, then:

```bash
ops/recorder-vm.sh rotate-token
```

Run the SQL it prints on the main VM: it adds the new token's hash and deletes every other. The old token stops working then. Between the two steps the recorder gets 401 and records nothing. Go on again. If the script failed halfway, run it again; `create` with the same arguments prints the SQL for the token the VM has now.

**If it leaked, cut it off first:** `delete from recorder_token;`, then rotate.

## Update the image

```bash
ops/recorder-vm.sh set-image <commit sha on main>      # pause first
```

It also installs `recorder/recorder.service` from your checkout, so check out the same commit. To go back, run it with the old sha.

## Change the size

```bash
ops/recorder-vm.sh resize Standard_D2as_v4      # no pause needed: the VM stays off
```

The subscription allows 4 vCPUs of this family, so D4as_v4 leaves none for a second test VM.

## What it costs

Prices from Azure's retail price API for the VM's region on 2026-12-22, in USD:

| | While running | Per month while deallocated |
|---|---|---|
| Standard_D2as_v4 | $0.0909/hour | $0 |
| Standard_D4as_v4 | $0.182/hour | $0 |
| Disk (32 GB Standard SSD, E4) | included in the month | $2.64 |
| Default outbound access (used) | $0 | $0 |
| *Standard public IP (not used)* | | *$0.005/hour: about $3.65* |
| *NAT gateway (not used)* | *plus $0.045/GB* | *$0.045/hour: about $33, plus its public IP* |

So 2–3 class hours a day is about $8–11 a month on D2as_v4, and about $14–19 on D4as_v4. A VM left on by mistake costs about $2.20 a day (D4as_v4: $4.40). Only `VM deallocated` stops the hourly charge; `VM stopped` doesn't.

**Only the worker turns the VM off.** If the main VM or the worker stays down during a class, nothing else does. So when healthchecks.io says the reminders stopped, also run `ops/recorder-vm.sh status`, and if it says `VM running`, `az vm deallocate -g course-manager-rg -n cm-recorder`.

**The disk** holds Ubuntu, one image (about 5.4 GB unpacked; two during an update) and the recordings not yet uploaded: about 10 GB or more is free for them. A recording whose upload failed stays for a week. They are in Docker volumes on this disk, not in the image or the container, so `rotate-token`, `set-image` and `resize` keep them. Never run `docker volume prune` or `docker system prune --volumes` on the VM. They go with the disk when the VM is deleted.

## When a class wasn't recorded

1. **The Activity Log** and the class say why, for example "not let in from the waiting room". Those need nothing here.
2. **No reason there, or it never started?** Check that the Course has recording on, the class has a Zoom link, and Google Drive is connected in Settings.
3. **The VM didn't start:** run the two checks in *Check*. On the main VM, `sudo docker compose logs --since 3h worker | grep -i recorder`.
4. **The VM started but took no class:** see when the app last heard from it: `select created_at, last_used_at from recorder_token;`. An old or empty `last_used_at` means its token isn't accepted (rotate it), the image didn't start, or the VM has no internet.
5. **The recorder's own log** (it holds no link, passcode or token). Pause first, then:

   ```bash
   az vm start -g course-manager-rg -n cm-recorder
   az vm run-command invoke -g course-manager-rg -n cm-recorder --command-id RunShellScript \
     --scripts "journalctl -u recorder --since -1d --no-pager | tail -n 40; df -h / | tail -1" --query "value[0].message" -o tsv
   az vm deallocate -g course-manager-rg -n cm-recorder      # don't forget this one
   ```

   Run Command returns the last 4 KB, and keeps the script and its output on the VM (`/var/lib/waagent`). Microsoft doesn't say whether either is logged on Azure's side, so **never print the token with it**.

The link is given to the recorder once. A class that failed isn't tried again.

## Remove everything

1. On the main VM, empty `RECORDER_VM_ID=` in `.env` and run `sudo docker compose up -d worker`. Recording stops.
2. On the laptop, `ops/recorder-vm.sh --dry-run delete`, then `ops/recorder-vm.sh delete`. **Recordings still on the VM are lost.** It removes the role and its assignment, the VM with its disk and the Docker volumes on it, and its network. The VM and network go only if they are tagged `purpose=course-manager-recorder`; a disk left over from a VM that was never finished goes by its name (`cm-recorder_…`), and only if nothing is attached to it. The role goes even if the VM was already deleted in the portal. It can be run again if it stops halfway. It never touches the main VM.
3. On the main VM's database: `delete from recorder_token;`
4. Turn the main VM's identity off, if `az role assignment list --all --assignee-object-id <its principalId>` shows nothing else uses it: `az vm identity remove -g course-manager-rg -n course-manager-vm`.
