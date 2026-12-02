// Written for TizenShelf (GPL-3.0).
package io.github.tizenshelf.tizenshelf.installer;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(TcpSocketPlugin.class);
    super.onCreate(savedInstanceState);
  }
}
