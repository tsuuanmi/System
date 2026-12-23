package Coalitions;
# The stand-in for one system call of macOS in tool.py's perl: proc_info asks for the coalition of a process.
use strict;
use warnings;

my %keepers;
for my $file (glob "$ENV{COALITIONS}/*.job $ENV{COALITIONS}/*.removed") {
    open my $in, '<', $file or next;
    $keepers{$1} = 1 if <$in> =~ /"keeper": (\d+)/;
}

my $unreadable = 0;
if (open my $in, '<', "$ENV{COALITIONS}/unreadable") { $unreadable = <$in> + 0 }

sub parent {
    open my $in, '<', "/proc/$_[0]/stat" or return;
    my $line = <$in> // return;
    my ($state, $parent) = $line =~ /.*\) (\S) (\d+)/ or return;
    return $state eq 'Z' ? undef : $parent;
}

BEGIN {
    no warnings 'once';
    *CORE::GLOBAL::syscall = sub {
        die "not the call that asks for a coalition: @_[0 .. 4], $_[6]\n" unless "@_[0, 1, 3, 4, 6]" eq '336 2 20 1 64' && length $_[5] == 64;
        my $pid = $_[2];
        if ($pid == $unreadable) { $! = 1; return -1 }
        my $parent = parent($pid);
        unless (defined $parent) { $! = 3; return -1 }
        while ($parent && !$keepers{$parent}) { $parent = parent($parent) }
        # What no job started is in a coalition of its own.
        substr($_[5], 0, 8) = pack 'Q', $parent || 1;
        return 40;
    };
}
1;
