package org.intabtools.intabpdf;

import static org.junit.Assert.*;

import java.io.File;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

public class MainActivitySplashConfigTest {

    private File resolveResFile(String relativePath) {
        File direct = new File("src/main/" + relativePath);
        if (direct.exists()) return direct;
        return new File("android/app/src/main/" + relativePath);
    }

    private Document parseXml(String relativePath) throws Exception {
        File file = resolveResFile(relativePath);
        assertTrue("Missing file: " + file.getPath(), file.exists());
        return DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file);
    }

    private String readResourceValue(String relativePath, String tag, String name) throws Exception {
        Document doc = parseXml(relativePath);
        NodeList nodes = doc.getElementsByTagName(tag);
        for (int i = 0; i < nodes.getLength(); i++) {
            Element el = (Element) nodes.item(i);
            if (name.equals(el.getAttribute("name"))) {
                return el.getTextContent().trim();
            }
        }
        fail("Resource " + tag + "[name=" + name + "] not found in " + relativePath);
        return null;
    }

    private String readStyleItem(String relativePath, String styleName, String itemName) throws Exception {
        Document doc = parseXml(relativePath);
        NodeList styles = doc.getElementsByTagName("style");
        for (int i = 0; i < styles.getLength(); i++) {
            Element style = (Element) styles.item(i);
            if (!styleName.equals(style.getAttribute("name"))) continue;
            NodeList items = style.getElementsByTagName("item");
            for (int j = 0; j < items.getLength(); j++) {
                Element item = (Element) items.item(j);
                if (itemName.equals(item.getAttribute("name"))) {
                    return item.getTextContent().trim();
                }
            }
        }
        fail("Style item " + styleName + "." + itemName + " not found in " + relativePath);
        return null;
    }

    @Test
    public void splashBackgroundPreservesLightAndDarkIdentityWithMatchingSystemBars() throws Exception {
        assertEquals("#FFFFFF", readResourceValue("res/values/colors.xml", "color", "splash_background").toUpperCase());
        assertEquals("#000000", readResourceValue("res/values-night/colors.xml", "color", "splash_background").toUpperCase());
        assertEquals("true", readResourceValue("res/values/bools.xml", "bool", "splash_light_system_bars"));
        assertEquals("false", readResourceValue("res/values-night/bools.xml", "bool", "splash_light_system_bars"));
    }

    @Test
    public void splashStylesUseStandaloneArtworkAndMatchingSystemBars() throws Exception {
        assertTrue(resolveResFile("res/drawable-xxxhdpi/splash_logo.png").isFile());
        Element dark = parseXml("res/drawable-night/splash_logo.xml").getDocumentElement();
        assertEquals("@mipmap/ic_launcher_foreground", dark.getAttribute("android:src"));
        assertFalse(dark.hasAttribute("android:tint"));
        for (String styleFile : new String[]{"res/values/styles.xml", "res/values-v27/styles.xml"}) {
            assertEquals("@color/splash_background",
                readStyleItem(styleFile, "AppTheme.NoActionBarLaunch", "windowSplashScreenBackground"));
            assertEquals("@drawable/splash_logo",
                readStyleItem(styleFile, "AppTheme.NoActionBarLaunch", "windowSplashScreenAnimatedIcon"));
            assertEquals("@style/AppTheme.NoActionBar",
                readStyleItem(styleFile, "AppTheme.NoActionBarLaunch", "postSplashScreenTheme"));
            assertEquals("@color/splash_background",
                readStyleItem(styleFile, "AppTheme.NoActionBarLaunch", "android:statusBarColor"));
            assertEquals("@color/splash_background",
                readStyleItem(styleFile, "AppTheme.NoActionBarLaunch", "android:navigationBarColor"));
            assertEquals("@bool/splash_light_system_bars",
                readStyleItem(styleFile, "AppTheme.NoActionBarLaunch", "android:windowLightStatusBar"));
        }
        assertEquals("@bool/splash_light_system_bars",
            readStyleItem("res/values-v27/styles.xml", "AppTheme.NoActionBarLaunch", "android:windowLightNavigationBar"));
    }
}
