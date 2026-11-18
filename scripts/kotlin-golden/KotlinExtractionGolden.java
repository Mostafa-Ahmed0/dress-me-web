// Runs the compiled Kotlin GarmentColorAnalysis (from the Android project's build output, read only)
// on the QA PNGs and on the synthetic images dumped by test/dump-synthetic.test.ts, and prints JSON:
// { "<name>": [[argb, proportion], ...], ... }. See 'Parity with the Android app' in the project README.
import com.wardrobematch.app.image.GarmentColorAnalysis;
import com.wardrobematch.app.model.ItemColor;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

public class KotlinExtractionGolden {
    public static void main(String[] args) throws Exception {
        File qaDir = new File(args[0]);
        File binDir = new File(args[1]);
        StringBuilder sb = new StringBuilder("{\n");
        boolean first = true;
        File[] pngs = qaDir.listFiles((d, n) -> n.endsWith(".png"));
        Arrays.sort(pngs);
        for (File f : pngs) {
            BufferedImage img = ImageIO.read(f);
            int w = img.getWidth(), h = img.getHeight();
            int[] px = img.getRGB(0, 0, w, h, null, 0, w);
            first = append(sb, first, f.getName(), GarmentColorAnalysis.INSTANCE.extract(px, w, h, 5));
        }
        File[] bins = binDir.listFiles((d, n) -> n.endsWith(".bin"));
        Arrays.sort(bins);
        for (File f : bins) {
            try (DataInputStream in = new DataInputStream(new java.io.BufferedInputStream(new FileInputStream(f)))) {
                int w = in.readInt(), h = in.readInt(), max = in.readInt();
                int[] px = new int[w * h];
                for (int i = 0; i < px.length; i++) px[i] = in.readInt();
                first = append(sb, first, f.getName().replace(".bin", ""), GarmentColorAnalysis.INSTANCE.extract(px, w, h, max));
            }
        }
        sb.append("\n}\n");
        System.out.print(sb);
    }

    private static boolean append(StringBuilder sb, boolean first, String name, List<ItemColor> colors) {
        if (!first) sb.append(",\n");
        sb.append("  \"").append(name).append("\": [");
        for (int i = 0; i < colors.size(); i++) {
            ItemColor c = colors.get(i);
            if (i > 0) sb.append(", ");
            sb.append("[").append(c.getArgb()).append(", ").append(String.format(Locale.US, "%.9f", (double) c.getProportion())).append("]");
        }
        sb.append("]");
        return false;
    }
}
