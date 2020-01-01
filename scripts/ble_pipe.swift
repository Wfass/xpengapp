// Minimal CoreBluetooth pipe for the XPeng BLE key service.
// Connects to a peripheral advertising the key service, enables indications on the
// notify characteristic, then executes commands read from stdin:
//   W <hex>   write bytes to the write characteristic (with response)
//   Q         disconnect and exit
// Events are printed to stdout: READY, IND <hex>, WROTE, DONE, LOG <text>
import CoreBluetooth
import Foundation

let serviceUUID = CBUUID(string: "0000ED28-ABAB-406D-832D-7AD799B479F7")
let writeUUID = CBUUID(string: "0000ED28-ABAB-9C8C-2801-B1A015E46D6C")
let notifyUUID = CBUUID(string: "0000ED28-ABAB-9C8C-2802-D3DF573FF530")

func out(_ s: String) {
    print(s)
    fflush(stdout)
}

func hex(_ d: Data) -> String {
    return d.map { String(format: "%02x", $0) }.joined()
}

func unhex(_ s: String) -> Data? {
    var bytes = [UInt8]()
    var idx = s.startIndex
    while idx < s.endIndex, let next = s.index(idx, offsetBy: 2, limitedBy: s.endIndex),
          let b = UInt8(s[idx..<next], radix: 16) {
        bytes.append(b)
        idx = next
    }
    return bytes.isEmpty ? nil : Data(bytes)
}

final class Pipe: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    var central: CBCentralManager!
    var peripheral: CBPeripheral?
    var writeChar: CBCharacteristic?
    var queue = [Data]()
    var busy = false
    var target: String?

    override init() {
        super.init()
        central = CBCentralManager(delegate: self, queue: nil)
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        out("LOG state=\(c.state.rawValue)")
        if c.state == .poweredOn {
            // The car does not advertise the key service UUID, so always scan everything and
            // match the peripheral by identifier (or by the XPED-<mac> name) afterwards.
            central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = p.identifier.uuidString
        if CommandLine.arguments.contains("--scan-all") {
            let name = p.name ?? "-"
            var info = ""
            if let m = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data { info += " mfg=" + hex(m) }
            if let svcs = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] { info += " svc=" + svcs.map { $0.uuidString }.joined(separator: ",") }
            out("FOUND \(id) rssi=\(RSSI) name=\(name)\(info)")
            return
        }
        if let t = target {
            let wantedMac = t.replacingOccurrences(of: ":", with: "").uppercased()
            if t != id && !(p.name ?? "").uppercased().hasSuffix(wantedMac) { return }
        }
        if peripheral != nil { return }
        peripheral = p
        p.delegate = self
        out("LOG found rssi=\(RSSI)")
        c.stopScan()
        c.connect(p, options: nil)
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        out("LOG connected")
        p.discoverServices([serviceUUID])
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        out("LOG connect-failed \(error.map { "\($0)" } ?? "")")
        out("DONE failed")
        exit(2)
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        out("LOG disconnected \(error.map { "\($0)" } ?? "")")
        out("DONE disconnected")
        exit(0)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard let s = p.services?.first(where: { $0.uuid == serviceUUID }) else {
            out("LOG service-missing")
            out("DONE failed")
            exit(3)
        }
        p.discoverCharacteristics([writeUUID, notifyUUID], for: s)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        for ch in s.characteristics ?? [] {
            if ch.uuid == writeUUID { writeChar = ch }
            if ch.uuid == notifyUUID { p.setNotifyValue(true, for: ch) }
        }
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor ch: CBCharacteristic, error: Error?) {
        out("LOG notify=\(ch.isNotifying) \(error.map { "\($0)" } ?? "")")
        if ch.isNotifying { out("READY") }
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
        guard let d = ch.value else { return }
        out("IND \(hex(d))")
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor ch: CBCharacteristic, error: Error?) {
        out("WROTE\(error.map { " error \($0)" } ?? "")")
        busy = false
        flush()
    }

    func flush() {
        guard !busy, let ch = writeChar, !queue.isEmpty else { return }
        busy = true
        let d = queue.removeFirst()
        peripheral?.writeValue(d, for: ch, type: .withResponse)
    }

    func run() {
        out("LOG running")
        while let line = readLine() {
            let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
            guard let cmd = parts.first else { continue }
            switch cmd {
            case "W":
                if parts.count > 1, let d = unhex(parts[1]) { queue.append(d); flush() }
            case "Q":
                if let p = peripheral { central.cancelPeripheralConnection(p) } else { out("DONE none"); exit(0) }
            default:
                break
            }
        }
        RunLoop.current.run(until: Date().addingTimeInterval(0.2))
    }
}

let args = CommandLine.arguments
let pipe = Pipe()
if let i = args.firstIndex(of: "--target") , i + 1 < args.count { pipe.target = args[i + 1] }
DispatchQueue.global(qos: .userInitiated).async { pipe.run() }
RunLoop.main.run()
