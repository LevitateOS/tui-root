#!/bin/sh
# Re-record the stand-in's documents (see ./recpart) from the real recpart. Every plan
# and dry run reads a fixture disk's recorded inventory (inspect-<disk>.json, via
# --inventory), so nothing touches a device. A real apply needs root and a disk, so
# apply-<name>.json is the dry run with every step marked as run (status 0), and
# dry-run-refused.json is the ab dry run with the warning a mounted disk gives.
# RECPART overrides the binary (default: cargo run -p recpart).
set -eu
cd "$(dirname "$0")"
recpart() { ${RECPART:-cargo run -q -p recpart --} "$@"; }

# The fixture disks: vdz empty (the template stories' disk), vdy Windows with its EFI
# partition, vdx one nearly full ext4 partition, vdw a partition off 4 KiB alignment, vdv
# a running Fedora-style system (XFS root mounted at /, XFS /boot, swap): nothing shrinks,
# vdu a bare LUKS container (no partition table), vdt an empty 40 GB disk (37.3 GiB: the
# default root size shrinks to fit it).
for disk in vdt vdu vdv vdw vdx vdy vdz; do
	recpart inspect --disk "/dev/$disk" --inventory "inspect-$disk.json" --json >inspect.tmp
	mv inspect.tmp "inspect-$disk.json"
done
jq -s '{schema_version: 2, disks: [.[0].disk]}' inspect-vdz.json >list-disks.json
jq -s '{schema_version: 2, disks: [.[].disk]}' inspect-vdu.json inspect-vdv.json inspect-vdw.json inspect-vdx.json inspect-vdy.json inspect-vdz.json inspect-vdt.json >list-disks-all.json
# The installer medium (a USB stick the live system runs from) and, with --all, a loop
# device: no real recpart lists these on the recording machine, so they are added here.
jq '.disks += [{"path":"/dev/sdm","size_bytes":16008609792,"logical_sector_bytes":512,"physical_sector_bytes":512,"model":"Fixture USB Stick","vendor":"unknown","serial":"FIXTURE0099","transport":"usb","rotational":false,"removable":true,"read_only":false,"install_medium":true}]' \
	list-disks.json >list-disks-medium.json
jq '.disks += [{"path":"/dev/loop0","size_bytes":1073741824,"logical_sector_bytes":512,"physical_sector_bytes":512,"model":"unknown","vendor":"unknown","serial":"unknown","transport":"unknown","rotational":false,"removable":false,"read_only":true,"install_medium":false}]' \
	list-disks-medium.json >list-disks-medium-all.json

as_applied='.dry_run = false | .disk_checks_skipped = false | .steps |= map(.dry_run = false | .status = 0)'

# record <name> <disk> <mode> [recpart args]: plan-<name>, dry-run-<name> and
# apply-<name>, or error-<name> when recpart refuses the plan.
record() {
	name=$1 disk=$2 mode=$3
	shift 3
	set -- --disk "/dev/$disk" --mode "$mode" --inventory "inspect-$disk.json" --json "$@"
	rm -f "plan-$name.json" "dry-run-$name.json" "apply-$name.json" "error-$name.json"
	if recpart plan "$@" >"plan-$name.json" 2>"error-$name.json"; then
		rm "error-$name.json"
		recpart apply --dry-run "$@" >"dry-run-$name.json"
		jq "$as_applied" "dry-run-$name.json" >"apply-$name.json"
	else
		rm "plan-$name.json"
	fi
}

# The templates: on vdz under the names the template stories use, plan-<mode>-<disk> elsewhere.
for mode in ab mutable; do
	record "$mode" vdz "$mode"
	for disk in vdt vdu vdw vdx vdy; do
		record "$mode-$disk" "$disk" "$mode"
	done
done
# A typed root size (the erase method's size field): 10 GiB on the 64 GiB disk, and the
# 40 GB disk at 9 GiB (more than its default, which shrinks to fit).
record ab-root10240 vdz ab --root-a-size-mb 10240 --root-b-size-mb 10240
record ab-vdt-root9216 vdt ab --root-a-size-mb 9216 --root-b-size-mb 9216
# An encrypted template install (the "encrypted plan" story): a dummy
# passphrase on a file; plan and dry-run validate it but keep nothing.
printf 'correct horse battery staple' > /tmp/recpart-story-passphrase
record ab-encrypted vdz ab --encrypt --passphrase-file /tmp/recpart-story-passphrase
rm -f /tmp/recpart-story-passphrase
# A real apply also reports the recovery key it made (shown once, on the Done page); a dry
# run keeps none, so the stand-in's applied document gets a made-up key (64 modhex letters)
# and the containers the handoff lists. The "recovery key" story reads it.
jq '.encryption = {recovery_key: "cbdefghijklnrtuvvutrnlkjihgfedbcdbcfehgjiknlrtvulnkjrthgvuefdcbi", key_file: .handoff.key_file, devices: .handoff.devices}' \
	apply-ab-encrypted.json >apply.tmp
mv apply.tmp apply-ab-encrypted.json
jq '.disk_checks_skipped = false | .warnings = ["E001: [preflight] expected target disk and child partitions are not mounted, observed mounted points detected: /run/media/old. remediation: Unmount all target disk partitions before destructive apply."]' \
	dry-run-ab.json >dry-run-refused.json

# Manual layouts (layouts/<name>.json): the ones that plan, then one per refusal.
while read -r name disk mode; do
	record "$name" "$disk" "$mode" --layout "layouts/$name.json"
done <<'LAYOUTS'
manual-ab vdz ab
manual-mutable-swap vdz mutable
dualboot vdy ab
replace-vdx vdx mutable
refuse-keep-root vdx mutable
refuse-no-room vdx mutable
refuse-unequal-slots vdz ab
refuse-duplicate-mountpoint vdz mutable
refuse-small-slot vdz ab
refuse-efi-too-small vdz ab
refuse-resize-msr vdy ab
refuse-shrink-below-used vdx mutable
refuse-misaligned vdw mutable
refuse-disk-changed vdy ab
edit-empty vdz ab
edit-dualboot vdy ab
edit-vdy-none vdy ab
edit-vdy-shrunk vdy ab
edit-vdy-setup vdy ab
edit-vdz-setup vdz ab
edit-vdv-none vdv ab
LAYOUTS
