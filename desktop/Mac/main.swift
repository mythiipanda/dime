import AppKit

let application = NSApplication.shared
let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                          appropriateFor: nil, create: true)
guard let resources = Bundle.main.resourceURL else { exit(EXIT_FAILURE) }
let app = App(directory: support.appendingPathComponent("Dime"), resources: resources)
application.setActivationPolicy(.regular)
application.delegate = app
application.run()
