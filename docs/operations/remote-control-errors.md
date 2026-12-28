---
summary: The run of reopen-remote-control.sh ended with ERROR - what each line means, and what is safe to do
related: ["[[docs/operations/reopen-remote-control]]", "[[docs/operations/remote-control-servers]]"]
---
# When moving a Remote Control server fails

An `ERROR` line of [`reopen-remote-control.sh`](reopen-remote-control.md) ends the run. The projects after the one named are not touched. Fix the cause and run the command again.

**The next run leaves a project whose new server runs alone, its threads unchecked.** So after `not ready` or `does not show every thread`, first read its pane in the window `rc` and look for its threads in the Claude app.

| The line says | What to do |
| --- | --- |
| `another run has not ended` | Wait for it: read the window `move` |
| `is not a link to an installed program` | Run the `ln` command it prints, with one of the versions it lists. It replaces what is there: keep a copy of a wrapper you still need |
| `no directory to move`, `not an absolute path` | Correct `remote-control.txt` |
| `more than one server` | End all but one by hand |
| `--no-create-session-in-dir` | Ending this server archives its sessions, by the official documentation. Have them finish and save their work, then end it by hand and start it without the option |
| `does not have the form this script knows` | [The record](remote-control-servers.md#the-record) has another form. Do not stop the server until you know what changed |
| `names the server ..., so its threads would not come back here` | The directory was [renamed](#a-renamed-directory) after the server started, or its record is another's. The line gives the path of the record that names the server |
| `names process ..., which still runs and works in` | The server of this directory's record is not the one found there: its directory was renamed or removed, or it was started under another program name. A second server would serve the same threads. Have its threads save their work, end that process by hand, then run again |
| `older than 3.5 hours` | Its open threads may not come back. Stop it by hand only when their work is saved |
| `running sessions and no record of this directory`, `running sessions and its record ... cannot be read` | Nothing says which threads it serves. Stop it by hand only when their work is saved |
| `did not end within 60 seconds`, `another server is there` | Find what holds or restarts the server, a service for example |
| `the record could not be copied`, `no pane could be opened` | Fix the disk or tmux. After `no pane` the server may be stopped: start it again soon, within the four hours |
| `not ready after 60 seconds`, `the new server ended` | Read the pane. Start `claude remote-control` there by hand if it ended |
| `run is what this script starts` | Run the script without an argument |
| `does not show every thread that was open` | Compare the record with the copy the line names, and look in the Claude app |

With a server already stopped, as after an interrupted run, the next run starts one. It waits for the open threads only when the directory's record can be read and is at most 3.5 hours old.

## A renamed directory

A server's threads are in the record of the name its directory had at the start, and a server started under the new name would not bring them back. Either give the directory its old name back for the move, and list that name, or let the threads finish their work and end the server by hand.
