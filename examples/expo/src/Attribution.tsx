import { Linking, StyleSheet, Text, View } from "react-native";
import { ATTRIBUTION, ATTRIBUTION_LINKS } from "@opencampingdb/ocdb-js/places";

const LABELS = ["OpenStreetMap copyright", "Open Camping DB"];

/**
 * The attribution line every screen with Open Camping DB data must show, with its links. In a phone app, a map or a
 * list may show a shorter line where space is tight, if tapping it opens a credits screen:
 * https://github.com/opencampingdb/data/blob/main/docs/connecting/attribution.md#a-short-line-in-phone-apps
 */
export function Attribution({ text = ATTRIBUTION }: { text?: string }) {
  return (
    <View style={styles.box}>
      <Text style={styles.line}>{text}</Text>
      <View style={styles.links}>
        {ATTRIBUTION_LINKS.map((url, i) => (
          <Text key={url} style={styles.link} accessibilityRole="link" onPress={() => Linking.openURL(url)}>
            {LABELS[i] ?? url}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { paddingVertical: 10, paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#ccc", backgroundColor: "#fafafa" },
  line: { fontSize: 12, color: "#333" },
  links: { flexDirection: "row", gap: 16, marginTop: 4 },
  link: { fontSize: 12, color: "#0a58ca", textDecorationLine: "underline" },
});
