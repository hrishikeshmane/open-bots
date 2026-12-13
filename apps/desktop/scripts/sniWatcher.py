#!/usr/bin/env python3
# A StatusNotifierWatcher for a test session with no desktop (launchCheck.mjs --tray). A Linux
# panel's tray is a StatusNotifier host: an app's tray icon registers with the watcher on the
# session bus, and the panel reads the item's properties and its menu (com.canonical.dbusmenu)
# from the app. This stands in for the panel's watcher only; launchCheck.mjs then reads the item
# and its menu itself, as a panel would. Without a watcher Electron has nowhere to put its icon.
#
#   dbus-run-session -- python3 sniWatcher.py
#
# One JSON line per event on stdout: {"event": "ready"} once the name is owned, then
# {"event": "item", "bus": NAME, "path": PATH} for each item that registers; every call and
# property read as {"event": "call" | "get", …}, so a run that registers nothing says how far it got. Needs PyGObject
# (Debian/Ubuntu: python3-gi).
import json
import sys

from gi.repository import Gio, GLib

XML = """<node><interface name="org.kde.StatusNotifierWatcher">
<method name="RegisterStatusNotifierItem"><arg type="s" direction="in"/></method>
<method name="RegisterStatusNotifierHost"><arg type="s" direction="in"/></method>
<property name="RegisteredStatusNotifierItems" type="as" access="read"/>
<property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
<property name="ProtocolVersion" type="i" access="read"/>
<signal name="StatusNotifierItemRegistered"><arg type="s"/></signal>
<signal name="StatusNotifierItemUnregistered"><arg type="s"/></signal>
<signal name="StatusNotifierHostRegistered"/>
</interface></node>"""
INTERFACE = Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0]
items = []


def say(**fields):
    print(json.dumps(fields), flush=True)


def on_call(connection, sender, path, interface, method, parameters, invocation):
    say(event="call", sender=sender, method=method)
    if method == "RegisterStatusNotifierItem":
        service = parameters.unpack()[0]
        # An item names its bus name, or (as some do) only its object path on the caller's name.
        item = {"bus": sender, "path": service} if service.startswith("/") else {"bus": service, "path": "/StatusNotifierItem"}
        items.append(item)
        say(event="item", sender=sender, **item)
        connection.emit_signal(None, "/StatusNotifierWatcher", "org.kde.StatusNotifierWatcher", "StatusNotifierItemRegistered", GLib.Variant("(s)", (service,)))
    invocation.return_value(None)


def on_get(connection, sender, path, interface, name):
    say(event="get", sender=sender, property=name)
    if name == "RegisteredStatusNotifierItems":
        return GLib.Variant("as", [item["bus"] + item["path"] for item in items])
    if name == "IsStatusNotifierHostRegistered":
        return GLib.Variant("b", True)
    return GLib.Variant("i", 0)


def on_bus(connection, name):
    connection.register_object("/StatusNotifierWatcher", INTERFACE, on_call, on_get, None)


def on_lost(connection, name):
    say(event="lost", name=name)
    sys.exit(1)


Gio.bus_own_name(Gio.BusType.SESSION, "org.kde.StatusNotifierWatcher", Gio.BusNameOwnerFlags.NONE, on_bus, lambda connection, name: say(event="ready", name=name), on_lost)
GLib.MainLoop().run()
