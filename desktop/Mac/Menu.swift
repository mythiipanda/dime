import AppKit
import WebKit

extension App: NSMenuItemValidation {
    func makeMenu() -> NSMenu {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let child = NSMenu(title: title)
            main.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = child
            return child
        }
        @discardableResult
        func item(_ parent: NSMenu, _ label: String, _ key: String, _ action: String,
                  modifiers: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
            let entry = parent.addItem(withTitle: label, action: #selector(performMenuAction(_:)), keyEquivalent: key)
            entry.representedObject = action
            entry.keyEquivalentModifierMask = modifiers
            entry.target = self
            return entry
        }
        let app = menu("Dime")
        app.addItem(withTitle: "About Dime", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Settings…", action: #selector(settings), keyEquivalent: ",").target = self
        item(app, "Connections…", "", "connections")
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Dime", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)),
                    keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Quit Dime", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = menu("File")
        item(file, "New Chat", "n", "new")
        file.addItem(.separator())
        item(file, "Export Saved Work…", "", "exportWork")
        item(file, "Import Saved Work…", "o", "importWork")
        item(file, "Reopen Workspace…", "", "reopenWork")
        item(file, "Show Workspace in Finder", "", "folder")
        file.addItem(.separator())
        item(file, "Print…", "p", "print")
        file.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        let edit = menu("Edit")
        edit.addItem(withTitle: "Undo", action: NSSelectorFromString("undo:"), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: NSSelectorFromString("redo:"), keyEquivalent: "Z")
        edit.addItem(.separator())
        for (name, key) in [("Cut", "x"), ("Copy", "c"), ("Paste", "v"), ("Select All", "a")] {
            let selector = name == "Select All" ? "selectAll:" : name.lowercased() + ":"
            edit.addItem(withTitle: name, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        edit.addItem(.separator())
        item(edit, "Find…", "f", "find")
        item(edit, "Find Next", "g", "findNext")
        item(edit, "Find Previous", "G", "findPrevious")
        let view = menu("View")
        item(view, "Command Menu", "k", "palette")
        view.addItem(.separator())
        item(view, "Actual Size", "0", "actual")
        item(view, "Zoom In", "+", "in")
        let equal = item(view, "Zoom In", "=", "in")
        equal.isHidden = true
        equal.allowsKeyEquivalentWhenHidden = true
        item(view, "Zoom Out", "-", "out")
        view.addItem(.separator())
        view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)),
                     keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]
        let go = menu("Go")
        item(go, "Back", "[", "back")
        item(go, "Forward", "]", "forward")
        go.addItem(.separator())
        item(go, "Project", "1", "project")
        item(go, "Notebooks", "2", "notebooks")
        item(go, "Dashboards", "3", "dashboards")
        item(go, "Sources", "4", "sources")
        item(go, "Library", "5", "briefs")
        go.addItem(.separator())
        item(go, "Research", "6", "compare")
        item(go, "Film Notes", "7", "scout")
        item(go, "Payroll", "8", "cap")

        let windows = menu("Window")
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windows
        let help = menu("Help")
        item(help, "Dime Guide", "", "help")
        item(help, "Data and Integrations", "", "integrations")
        NSApp.helpMenu = help
        return main
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        guard window.attachedSheet == nil else { return false }
        guard let action = item.representedObject as? String else { return true }
        switch action {
        case "compare": item.title = usesWarehouse ? "Compare" : "Research"
        case "scout": item.title = usesWarehouse ? "Scout" : "Film Notes"
        case "cap": item.title = usesWarehouse ? "Cap" : "Payroll"
        case "back": return browser?.view.canGoBack == true
        case "forward": return browser?.view.canGoForward == true
        case "in": return (browser?.view.pageZoom ?? 2) < 2
        case "out": return (browser?.view.pageZoom ?? 0.75) > 0.75
        case "exportWork": return canImportWork && browser != nil
        case "importWork": return canImportWork
        case "reopenWork": return canReopenWork
        case "folder", "help", "integrations": return true
        default: break
        }
        return browser?.view.window === window
    }

    @objc private func performMenuAction(_ sender: NSMenuItem) {
        guard let action = sender.representedObject as? String else { return }
        switch action {
        case "connections": connections(.google)
        case "exportWork": exportSavedWork()
        case "importWork": chooseSavedWork()
        case "reopenWork": reopenWorkspace()
        case "folder": showFolder()
        case "print": browser?.printPage()
        case "find": findInPage(.show)
        case "findNext": findInPage(.next)
        case "findPrevious": findInPage(.previous)
        case "back": browser?.view.goBack()
        case "forward": browser?.view.goForward()
        case "actual", "in", "out": zoom(action)
        case "help", "integrations":
            let path = action == "help" ? "#quickstart" : "/blob/main/INTEGRATIONS.md"
            if let url = URL(string: "https://github.com/mythiipanda/dime" + path) { NSWorkspace.shared.open(url) }
        default: browser?.command(action)
        }
    }
}
