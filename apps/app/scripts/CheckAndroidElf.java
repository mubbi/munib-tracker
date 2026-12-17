import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.regex.Pattern;
import java.util.zip.ZipFile;

/** Run with the Android build JDK. See https://developer.android.com/guide/practices/page-sizes */
class CheckAndroidElf {
    private static final int PAGE = 16 * 1024;
    private static final int PT_LOAD = 1;
    // AABs prefix lib/ with the module name. APKs use lib/ directly.
    private static final Pattern LIBRARY = Pattern.compile("([^/]+/)?lib/(arm64-v8a|x86_64)/[^/]+\\.so");

    // Only read the ELF64 header and program table, even for large model runtimes.
    private static boolean aligned(InputStream input) throws IOException {
        ByteBuffer elf = ByteBuffer.wrap(input.readNBytes(64)).order(ByteOrder.LITTLE_ENDIAN);
        if (elf.remaining() < 64 || elf.getInt(0) != 0x464c457f
                || elf.get(4) != 2 || elf.get(5) != 1) return false;
        long offset = elf.getLong(32); // e_phoff
        int size = Short.toUnsignedInt(elf.getShort(54)); // e_phentsize
        int count = Short.toUnsignedInt(elf.getShort(56)); // e_phnum
        if (offset < 64 || size < 56) return false;
        input.skipNBytes(offset - 64);
        boolean foundLoad = false;
        for (int i = 0; i < count; i++) {
            ByteBuffer ph = ByteBuffer.wrap(input.readNBytes(size)).order(ByteOrder.LITTLE_ENDIAN);
            if (ph.remaining() != size) return false;
            if (ph.getInt(0) != PT_LOAD) continue;
            foundLoad = true;
            long fileOffset = ph.getLong(8);
            long virtualAddress = ph.getLong(16);
            long alignment = ph.getLong(48);
            if (alignment < PAGE || alignment % PAGE != 0
                    || (virtualAddress - fileOffset) % PAGE != 0) return false;
        }
        return foundLoad;
    }

    public static void main(String[] args) throws IOException {
        int checked = 0;
        int failed = 0;
        try (ZipFile archive = new ZipFile(args[0])) {
            var entries = archive.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                if (!LIBRARY.matcher(entry.getName()).matches()) continue;
                checked++;
                try (var input = archive.getInputStream(entry)) {
                    if (!aligned(input)) {
                        System.err.println("Missing 16 KB ELF alignment: " + entry.getName());
                        failed++;
                    }
                }
            }
        }
        if (failed > 0) System.exit(1);
        System.out.println(checked == 0 ? "No 64-bit libraries to check."
                : "16 KB ELF alignment verified for " + checked + " 64-bit libraries.");
    }
}
