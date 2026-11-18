"""Portable enrollment of real managed/standalone launcher and lease contracts."""
from scripts.tests.test_cargo_worktree import CargoWorktreeTests as TestCargoWorktree
# This is the portable enrollment for all launcher cases; keep the unittest
# class intact so the independent script entry point runs the same assertions.
from scripts.tests.test_dev_smoke_launch import SmokeLaunchTests as TestDevSmokeLaunch
