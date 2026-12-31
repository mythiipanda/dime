import AppKit
import WebKit

@MainActor
final class PageFindBar: NSObject, NSSearchFieldDelegate {
    enum Action { case show, next, previous }

    private weak var page: WKWebView?
    private let accessory = NSTitlebarAccessoryViewController()
    private let field = NSSearchField()
    private let status = NSTextField(labelWithString: "")
    private let steps = NSSegmentedControl(labels: ["Previous", "Next"], trackingMode: .momentary,
                                           target: nil, action: nil)

    init(page: WKWebView) {
        self.page = page
        super.init()
        field.placeholderString = "Find on page"
        field.setAccessibilityLabel("Find on page")
        field.maximumRecents = 0
        field.delegate = self
        field.widthAnchor.constraint(equalToConstant: 240).isActive = true
        status.textColor = .secondaryLabelColor
        status.alignment = .right
        status.widthAnchor.constraint(equalToConstant: 80).isActive = true
        steps.target = self
        steps.action = #selector(move)
        steps.isEnabled = false
        steps.setToolTip("Previous match (⇧⌘G)", forSegment: 0)
        steps.setToolTip("Next match (⌘G)", forSegment: 1)
        let done = NSButton(title: "Done", target: self, action: #selector(dismiss))
        done.keyEquivalent = "\u{1b}"
        field.nextKeyView = steps
        steps.nextKeyView = done
        done.nextKeyView = page
        let bar = NSStackView()
        bar.setViews([status, field, steps, done], in: .trailing)
        bar.orientation = .horizontal
        bar.spacing = 8
        bar.alignment = .centerY
        bar.edgeInsets = NSEdgeInsets(top: 4, left: 8, bottom: 4, right: 12)
        for control in [status, field, steps, done] as [NSControl] { control.controlSize = .small }
        bar.setFrameSize(bar.fittingSize)
        accessory.view = bar
    }

    func perform(_ action: Action) {
        guard let page, let window = page.window else { return }
        let opening = !window.titlebarAccessoryViewControllers.contains(accessory)
        if opening || window.firstResponder === page {
            // WebKit moves a notebook editor’s selection to the start when it finds text elsewhere.
            // Keep just the caret range in WebKit’s isolated world while the bar has focus.
            page.evaluateJavaScript("""
                (() => {
                  delete globalThis.dimeRestoreCaret
                  const input = document.activeElement
                  if (!input?.matches('textarea, input:not([type]), input[type=text], input[type=search]')) return
                  const { selectionStart, selectionEnd, selectionDirection } = input
                  globalThis.dimeRestoreCaret = () => {
                    if (!input.isConnected) return
                    input.focus({ preventScroll: true })
                    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
                  }
                })()
                """, in: nil, in: .defaultClient)
        }
        if opening {
            // The standard title bar is hidden in full screen.
            if window.styleMask.contains(.fullScreen) {
                accessory.layoutAttribute = .bottom
                accessory.automaticallyAdjustsSize = false
                accessory.fullScreenMinHeight = accessory.view.fittingSize.height
            } else {
                accessory.layoutAttribute = .trailing
                accessory.view.setFrameSize(accessory.view.fittingSize)
            }
            window.addTitlebarAccessoryViewController(accessory)
        }
        window.makeFirstResponder(field)
        if action == .show || field.stringValue.isEmpty {
            field.selectText(nil)
        } else {
            search(backwards: action == .previous)
        }
    }

    @objc func dismiss() {
        guard let window = page?.window,
              let index = window.titlebarAccessoryViewControllers.firstIndex(of: accessory) else { return }
        let restore = window.firstResponder !== page
        window.removeTitlebarAccessoryViewController(at: index)
        window.makeFirstResponder(page)
        page?.evaluateJavaScript("""
            if (\(restore)) globalThis.dimeRestoreCaret?.()
            delete globalThis.dimeRestoreCaret
            """, in: nil, in: .defaultClient)
    }

    func controlTextDidChange(_ notification: Notification) {
        steps.isEnabled = false
        search(backwards: false)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        switch selector {
        case #selector(NSResponder.cancelOperation(_:)):
            dismiss()
        case #selector(NSResponder.insertNewline(_:)):
            search(backwards: NSApp.currentEvent?.modifierFlags.contains(.shift) == true)
        default:
            return false
        }
        return true
    }

    @objc private func move() {
        search(backwards: steps.selectedSegment == 0)
    }

    private func search(backwards: Bool) {
        let query = field.stringValue
        status.stringValue = ""
        guard !query.isEmpty else { return }
        let options = WKFindConfiguration()
        options.backwards = backwards
        let caret = field.currentEditor()?.selectedRange
        page?.find(query, configuration: options) { [weak self] result in
            guard let self, field.stringValue == query, let window = field.window else { return }
            // A match inside an editable web field can steal the next keystroke from Find.
            if let caret, window.firstResponder === page {
                window.makeFirstResponder(field)
                field.currentEditor()?.selectedRange = caret
            }
            steps.isEnabled = result.matchFound
            status.stringValue = result.matchFound ? "" : "No matches"
        }
    }
}
