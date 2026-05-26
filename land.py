import logging
from numpy import pi, sin, tan, sqrt
import numpy


class Land:
    def __init__(self, takeheight=1, length=10, landangle=30, landheight=10, takesx=0, takesy=0):
        self.r = 15
        self._build(takeheight, length, landangle, landheight, takesx, takesy)

    def _build(self, takeheight, length, landangle, landheight, takesx, takesy):
        self.angle = landangle * pi * 2. / 360.
        self.yy_info = numpy.zeros(3)
        self.xx_info = numpy.zeros(3)
        self.yy_info[0] = takesy - takeheight
        self.yy_info[1] = takesy - takeheight
        self.yy_info[2] = takesy - takeheight - landheight
        self.xx_info[0] = takesx
        self.xx_info[1] = takesx + length
        self.xx_info[2] = takesx + length + landheight / tan(self.angle)
        self.xx = numpy.linspace(self.xx_info[0], self.xx_info[2], 50)
        self.yy = numpy.array([self.alasgeom(x) for x in self.xx])

    def alasgeom(self, x):
        centerx = self.xx_info[1] - self.r * tan(self.angle / 2.)
        if x < centerx:
            return self.yy_info[1]
        elif x < centerx + self.r * sin(self.angle):
            return sqrt(self.r**2 - (x - centerx)**2) + (self.yy_info[1] - self.r)
        else:
            x_end = centerx + self.r * sin(self.angle)
            y_end = self.r * numpy.cos(self.angle) + self.yy_info[1] - self.r
            return y_end - (x - x_end) * numpy.tan(self.angle)
