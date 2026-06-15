#!/usr/bin/python


def osuma(lento, alastulo):
    for val in range(len(lento.sy)):
        if lento.sy[val] < alastulo.alasgeom(lento.sx[val]):
            return val
    return len(lento.sx)
