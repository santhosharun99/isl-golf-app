"""src.html -> app.html"""
import os, shutil
H = os.path.dirname(os.path.abspath(__file__))
shutil.copy(os.path.join(H, "src.html"), os.path.join(H, "app.html"))
