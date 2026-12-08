#!/bin/sh
# Container entrypoint for the hosted server (Dockerfile, docs/hosting.md).
#
# A platform mounts the persistent disk owned by root. The server must not
# run as root, so this script, started as root, creates the directories the
# server writes to, gives them to the unprivileged `node` user, and replaces
# itself with the server running as that user. Started as any other user
# (docker run --user …) it only creates the directories.
set -eu

volume=/var/lib/learnharness
auth_directory=$(dirname "${LH_AUTH_FILE:-$volume/auth.json}")
data_directory=${LH_DATA_DIR:-$volume/data}
home_directory=${HOME:-$volume/home}

if [ "$(id -u)" = "0" ]; then
	mkdir -p "$auth_directory" "$data_directory" "$home_directory"
	for directory in "$auth_directory" "$data_directory" "$home_directory"; do
		# Only when the owner is wrong: a recursive chown of a large disk on
		# every start would be slow for no reason.
		if [ "$(stat -c %U "$directory")" != "node" ]; then
			chown -R node:node "$directory"
		fi
	done
	chmod 700 "$auth_directory" "$data_directory" "$home_directory"
	exec setpriv --reuid=node --regid=node --init-groups "$@"
fi

mkdir -p "$auth_directory" "$data_directory" "$home_directory"
exec "$@"
